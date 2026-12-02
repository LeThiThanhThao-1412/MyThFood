/**
 * PM2 — chạy 4 app Next.js (PWA) ở production trên cùng một VPS.
 *
 *   pnpm install --frozen-lockfile       # cài dependency (1 lần / mỗi lần đổi lock)
 *   pnpm build:frontends                 # build 4 app (sinh service worker)
 *   pm2 start ecosystem.config.js        # khởi động 4 app
 *   pm2 save && pm2 startup              # tự chạy lại sau khi reboot
 *   pm2 reload ecosystem.config.js       # deploy phiên bản mới (zero-downtime)
 *
 * Mỗi app nghe 1 cổng nội bộ; Caddy (deploy/Caddyfile) làm TLS + reverse proxy.
 */
const FRONTENDS = [
  { name: "mythfood-consumer", dir: "apps/consumer-app", port: 4001 },
  { name: "mythfood-merchant", dir: "apps/merchant-app", port: 4002 },
  { name: "mythfood-driver", dir: "apps/driver-app", port: 4003 },
  { name: "mythfood-admin", dir: "apps/admin-portal", port: 4004 },
];

module.exports = {
  apps: FRONTENDS.map((app) => ({
    name: app.name,
    cwd: app.dir,
    // pnpm tạo symlink node_modules/next ngay trong từng app → chạy được binary này
    script: "node_modules/next/dist/bin/next",
    // `-H 127.0.0.1`: chỉ Caddy trên chính VPS gọi được; Internet KHÔNG vào
    // thẳng cổng 4001-4004 được (mặc định Next nghe 0.0.0.0). Đây là lớp bảo
    // vệ thứ hai, song song với Azure NSG và docker-compose.prod.yml.
    args: `start -p ${app.port} -H 127.0.0.1`,
    interpreter: "node",
    env: {
      NODE_ENV: "production",
      PORT: String(app.port),
    },
    autorestart: true,
    watch: false,
    max_memory_restart: "800M",
    time: true,
    merge_logs: true,
    out_file: `../../logs/pm2-${app.name}.out.log`,
    error_file: `../../logs/pm2-${app.name}.error.log`,
  })),
};
