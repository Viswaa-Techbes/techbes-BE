const { execFile } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const net = require('net');

const execFileAsync = promisify(execFile);

const WATCHDOG_LOG_PATH = '/var/log/techbes-watchdog.log';
const ALLOWED_PM2_SERVICES = ['techbes-api', 'techbes-app', 'cpad-app'];
const ALLOWED_PM2_SET = new Set(ALLOWED_PM2_SERVICES);

const MONITORED_FOLDERS = [
  { path: '/var/www/techbes-BE', label: 'Backend API (techbes-BE)' },
  { path: '/var/www/techbes-BE/uploads', label: 'Uploaded Media (uploads)' },
  { path: '/var/www/main_app', label: 'Main Website (main_app)' },
  { path: '/var/www/cpad/admin', label: 'Admin Panel (cpad/admin)' },
  { path: '/var/log', label: 'System Logs (/var/log)' },
];

const PM2_BIN = fs.existsSync('/usr/bin/pm2') ? '/usr/bin/pm2' : 'pm2';

function formatUptime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${sec % 60}s`;
}

async function runSafe(bin, args = [], timeout = 6000) {
  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout,
      maxBuffer: 1024 * 1024 * 4,
      env: { ...process.env, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', PM2_HOME: process.env.PM2_HOME || '/root/.pm2' },
    });
    return { ok: true, stdout: (stdout || '').trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: (err.stdout || '').trim(),
      error: err.message,
    };
  }
}

async function getCpuPercent() {
  const sample = () => {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      for (const type of Object.keys(cpu.times)) {
        total += cpu.times[type];
      }
      idle += cpu.times.idle;
    }
    return { idle, total, cores: cpus.length };
  };

  const start = sample();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const end = sample();

  const totalDelta = end.total - start.total;
  const idleDelta = end.idle - start.idle;
  const percent = totalDelta > 0 ? Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100)) : 0;

  return {
    usagePercent: Number(percent.toFixed(1)),
    cores: end.cores,
    loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
  };
}

async function getRamInfo() {
  // Prefer `free -m` on Linux so used reflects non-cache memory accurately
  if (process.platform === 'linux') {
    const res = await runSafe('free', ['-m']);
    if (res.ok && res.stdout) {
      const memLine = res.stdout.split('\n').find((line) => line.startsWith('Mem:'));
      if (memLine) {
        const parts = memLine.trim().split(/\s+/);
        const totalMb = Number(parts[1]) || 0;
        const usedMb = Number(parts[2]) || 0;
        const freeMb = Number(parts[3]) || 0;
        const availableMb = Number(parts[6]) || freeMb;
        if (totalMb > 0) {
          return {
            totalMb,
            usedMb,
            freeMb,
            availableMb,
            totalGb: Number((totalMb / 1024).toFixed(2)),
            usedGb: Number((usedMb / 1024).toFixed(2)),
            freeGb: Number((availableMb / 1024).toFixed(2)),
            usagePercent: Number(((usedMb / totalMb) * 100).toFixed(1)),
          };
        }
      }
    }
  }

  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));
  const usedMb = Math.max(0, totalMb - freeMb);
  return {
    totalMb,
    usedMb,
    freeMb,
    availableMb: freeMb,
    totalGb: Number((totalMb / 1024).toFixed(2)),
    usedGb: Number((usedMb / 1024).toFixed(2)),
    freeGb: Number((freeMb / 1024).toFixed(2)),
    usagePercent: totalMb > 0 ? Number(((usedMb / totalMb) * 100).toFixed(1)) : 0,
  };
}

async function getDiskInfo() {
  const res = await runSafe('df', ['-h', '/']);
  if (res.ok && res.stdout) {
    const lines = res.stdout.split('\n').filter(Boolean);
    if (lines.length >= 2) {
      const parts = lines[lines.length - 1].trim().split(/\s+/);
      if (parts.length >= 6) {
        const percentNum = parseFloat(String(parts[4]).replace('%', '')) || 0;
        return {
          filesystem: parts[0],
          total: parts[1],
          used: parts[2],
          free: parts[3],
          usagePercent: percentNum,
          mount: parts[5],
        };
      }
    }
  }
  return {
    filesystem: 'N/A',
    total: 'N/A',
    used: 'N/A',
    free: 'N/A',
    usagePercent: 0,
    mount: '/',
  };
}

let folderCache = { timestamp: 0, data: null };
const FOLDER_CACHE_TTL_MS = 60 * 1000;

async function getFolderSizes() {
  const now = Date.now();
  if (folderCache.data && now - folderCache.timestamp < FOLDER_CACHE_TTL_MS) {
    return folderCache.data;
  }

  const results = await Promise.all(
    MONITORED_FOLDERS.map(async (folder) => {
      const res = await runSafe('du', ['-sh', folder.path], 30000);
      if (res.ok && res.stdout) {
        const size = res.stdout.split(/\s+/)[0] || 'N/A';
        return { path: folder.path, label: folder.label, size, status: 'ok' };
      }
      return { path: folder.path, label: folder.label, size: 'N/A', status: 'unavailable' };
    })
  );

  // Cache only if at least one folder resolved cleanly
  if (results.some((r) => r.status === 'ok')) {
    folderCache = { timestamp: now, data: results };
  }
  return results;
}

async function getPm2Services() {
  const res = await runSafe(PM2_BIN, ['jlist'], 8000);
  const byName = new Map();

  if (res.ok && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout);
      if (Array.isArray(parsed)) {
        for (const proc of parsed) {
          if (ALLOWED_PM2_SET.has(proc.name)) {
            const pmUptime = proc.pm2_env?.pm_uptime || 0;
            const uptimeSeconds = pmUptime > 0 ? Math.max(0, (Date.now() - pmUptime) / 1000) : 0;
            const memBytes = proc.monit?.memory || 0;
            byName.set(proc.name, {
              name: proc.name,
              type: 'pm2',
              status: proc.pm2_env?.status || 'unknown',
              pid: proc.pid || null,
              cpuPercent: Number((proc.monit?.cpu ?? 0).toFixed(1)),
              memoryMb: Number((memBytes / (1024 * 1024)).toFixed(1)),
              uptimeSeconds: Math.floor(uptimeSeconds),
              uptimeLabel: proc.pm2_env?.status === 'online' ? formatUptime(uptimeSeconds) : '0m',
              restarts: Number(proc.pm2_env?.restart_time ?? 0),
              restartable: true,
            });
          }
        }
      }
    } catch {
      // Ignore JSON parse failure and fall back to offline entries
    }
  }

  return ALLOWED_PM2_SERVICES.map((name) => {
    if (byName.has(name)) return byName.get(name);
    return {
      name,
      type: 'pm2',
      status: 'offline',
      pid: null,
      cpuPercent: 0,
      memoryMb: 0,
      uptimeSeconds: 0,
      uptimeLabel: '—',
      restarts: 0,
      restartable: true,
    };
  });
}

async function getSystemdStatus(unit) {
  const res = await runSafe('systemctl', ['is-active', unit], 3000);
  const state = (res.stdout || '').trim().toLowerCase();
  return state || (res.ok ? 'active' : 'inactive');
}

function checkDnsTcp(host, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (reachable) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(53, host);
  });
}

async function getCronWatchdogStatus() {
  const res = await runSafe('crontab', ['-l'], 3000);
  if (res.ok && res.stdout.includes('techbes-watchdog.sh')) {
    const line = res.stdout.split('\n').find((l) => l.includes('techbes-watchdog.sh') && !l.trim().startsWith('#'));
    return {
      active: Boolean(line),
      schedule: line ? line.trim().split(/\s+/).slice(0, 5).join(' ') : '* * * * *',
    };
  }
  return { active: false, schedule: 'not scheduled' };
}

async function getWatchdogLogs(limit = 50) {
  try {
    const content = await fsp.readFile(WATCHDOG_LOG_PATH, 'utf8');
    const lines = content
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    return lines.slice(-limit);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    return [`[Error reading log: ${err.message}]`];
  }
}

async function appendWatchdogLog(line) {
  try {
    await fsp.appendFile(WATCHDOG_LOG_PATH, `${line}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

exports.getSystemMonitor = async (req, res, next) => {
  try {
    const [
      cpu,
      ram,
      disk,
      folders,
      pm2Services,
      nginxStatus,
      pm2RootStatus,
      certbotTimerStatus,
      dnsGoogle,
      dnsCloudflare,
      watchdogCron,
      watchdogLogs,
    ] = await Promise.all([
      getCpuPercent(),
      getRamInfo(),
      getDiskInfo(),
      getFolderSizes(),
      getPm2Services(),
      getSystemdStatus('nginx'),
      getSystemdStatus('pm2-root'),
      getSystemdStatus('certbot.timer'),
      checkDnsTcp('8.8.8.8'),
      checkDnsTcp('1.1.1.1'),
      getCronWatchdogStatus(),
      getWatchdogLogs(50),
    ]);

    const uptimeSeconds = Math.floor(os.uptime());

    return res.status(200).json({
      success: true,
      data: {
        collectedAt: new Date().toISOString(),
        hostname: os.hostname(),
        overview: {
          cpu,
          ram,
          disk,
          uptime: {
            seconds: uptimeSeconds,
            label: formatUptime(uptimeSeconds),
          },
        },
        storage: folders,
        services: {
          pm2: pm2Services,
          nginx: {
            name: 'nginx',
            type: 'systemd',
            status: nginxStatus === 'active' ? 'online' : nginxStatus,
            restartable: false,
          },
        },
        lifecycle: {
          bootUp: [
            {
              name: 'nginx',
              label: 'Nginx Reverse Proxy',
              status: nginxStatus === 'active' ? 'active' : nginxStatus,
              detail: 'systemd unit (immediate boot)',
            },
            {
              name: 'pm2-root',
              label: 'PM2 Process Manager',
              status: pm2RootStatus === 'active' ? 'active' : pm2RootStatus,
              detail: 'systemd unit (auto-resurrect apps)',
            },
            {
              name: 'dns',
              label: 'DNS Connectivity (8.8.8.8 / 1.1.1.1)',
              status: dnsGoogle || dnsCloudflare ? 'active' : 'down',
              detail: `8.8.8.8: ${dnsGoogle ? 'OK' : 'FAIL'} · 1.1.1.1: ${dnsCloudflare ? 'OK' : 'FAIL'}`,
            },
          ],
          scheduled: [
            {
              name: 'techbes-watchdog',
              label: 'Auto-Restart Watchdog Cron',
              status: watchdogCron.active ? 'active' : 'inactive',
              detail: `Schedule: ${watchdogCron.schedule}`,
            },
            {
              name: 'certbot.timer',
              label: 'SSL Certificate Renewal Timer',
              status: certbotTimerStatus === 'active' ? 'active' : certbotTimerStatus,
              detail: 'systemd timer (delayed/periodic)',
            },
          ],
        },
        watchdogLogs,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.restartService = async (req, res, next) => {
  try {
    const service = String(req.body?.service || '').trim();
    if (!ALLOWED_PM2_SET.has(service)) {
      return res.status(400).json({
        success: false,
        message: `Invalid service name. Allowed values: ${ALLOWED_PM2_SERVICES.join(', ')}`,
      });
    }

    const actor = req.user?.email || req.user?.id || 'admin';
    const restartRes = await runSafe(PM2_BIN, ['restart', service], 15000);
    const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

    if (!restartRes.ok) {
      await appendWatchdogLog(`${ts} | service=${service} | status=MANUAL | action=MANUAL_RESTART_FAILED | by=${actor}`);
      return res.status(500).json({
        success: false,
        message: `Failed to restart ${service}: ${restartRes.error || 'Unknown error'}`,
      });
    }

    await appendWatchdogLog(`${ts} | service=${service} | status=MANUAL | action=MANUAL_RESTART | by=${actor}`);

    // Brief pause so PM2 reports the new pid/status accurately
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [pm2Services, watchdogLogs] = await Promise.all([
      getPm2Services(),
      getWatchdogLogs(50),
    ]);
    const updatedStatus = pm2Services.find((s) => s.name === service) || null;

    return res.status(200).json({
      success: true,
      message: `${service} restarted successfully`,
      data: {
        service,
        updatedStatus,
        services: pm2Services,
        watchdogLogs,
      },
    });
  } catch (err) {
    next(err);
  }
};
