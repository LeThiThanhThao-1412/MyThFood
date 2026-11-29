# Hai bộ dữ liệu: NCKH và DEMO (chuyển bằng 1 lệnh)

Tài liệu này mô tả cách chạy **cùng một bộ backend** trên hai bộ CSDL tách biệt
hoàn toàn, phục vụ hai mục đích khác nhau:

| Bộ dữ liệu | CSDL                      | Dùng cho                                                     | Dữ liệu                    |
| ---------- | ------------------------- | ------------------------------------------------------------ | -------------------------- |
| **NCKH**   | `mythfood_<service>`      | thu thập số liệu nghiên cứu, chạy k6, phân tích              | 51.471 đơn, 183 user (mẫu) |
| **DEMO**   | `mythfood_demo_<service>` | demo/bảo vệ, thao tác thử thoải mái, xoá bao nhiêu cũng được | rỗng + tài khoản test      |

Bộ NCKH **chỉ đọc** trong toàn bộ quy trình này.

## 1. Kiến trúc: một postgres, hai bộ CSDL song song

```
Docker volume mythfood_postgres_data        <-- noi DUY NHAT chua du lieu
└── postgres:5432  (container mythfood-postgres)
    ├── mythfood_identity        ... mythfood_chat          <- BO NCKH (14 DB)
    └── mythfood_demo_identity   ... mythfood_demo_chat     <- BO DEMO (14 DB, schema y het)
```

- Không có container postgres thứ hai, không có volume thứ hai.
- Mỗi service chọn bộ CSDL qua biến môi trường `DATABASE_NAME`
  (`docker-compose.yml` đọc `${DB_NAME_<SERVICE>}`, giá trị nằm trong env file).
- `wallet-service` chạy với `synchronize: false` → CSDL demo **phải tồn tại sẵn**,
  nếu không service sẽ crash-loop. Vì vậy bộ demo được tạo trước bằng script.
- Image được **pin** qua `TAG` trong env file → chuyển bộ dữ liệu không build lại,
  không đổi version code.
- Postgres / Redis / Kafka / Zookeeper / Kong **không bị tạo lại** khi chuyển
  (`docker compose up -d --no-deps <14 service nghiệp vụ>`).

> ⚠ **Tuyệt đối không** chạy `docker compose down -v`, `docker volume rm mythfood_postgres_data`
> hay `docker system prune --volumes`. Volume đó chứa toàn bộ dữ liệu NCKH.

## 2. Bốn bước sử dụng

```powershell
cd D:\MyThFood\mythfood

# (0) Sao luu NCKH truoc khi lam bat cu thu gi (khuyen nghi, ~18 MB)
.\scripts\db\backup-nckh.ps1

# (1) Sinh .env.demo tu .env (TAG pin + DB_NAME_<SVC>=mythfood_demo_<svc>)
.\scripts\db\init-demo-env.ps1

# (2) Tao 14 CSDL demo: clone schema tu NCKH (chi doc) + seed bang tham chieu
.\scripts\db\create-demo-dbs.ps1

# (3) Chuyen backend sang bo DEMO (tao lai 14 container nghiep vu)
.\scripts\db\use-db.ps1 -Mode demo

# (3b) Tuy chon: admin 100 trieu + consumer/merchant/driver + nha hang/tai xe mau
.\scripts\db\seed-demo.ps1

# (4) Quay ve bo NCKH (bat ky luc nao)
.\scripts\db\use-db.ps1 -Mode nckh
```

Kiểm tra đang chạy bộ nào (chỉ đọc, không thay đổi gì):

```powershell
.\scripts\db\use-db.ps1 -Mode status
.\scripts\db\use-db.ps1            # tuong duong -Mode status (MAC DINH)
```

> Gọi `use-db.ps1` **không tham số** chỉ _xem_ trạng thái — đây là chủ ý để tránh
> vô tình tạo lại 14 container. Muốn chuyển bộ dữ liệu phải chỉ rõ `-Mode demo`
> hoặc `-Mode nckh`; cuối bảng trạng thái script luôn in 2 dòng gợi ý lệnh chuyển,
> và một lần chuyển thành công sẽ kết thúc bằng `DANG CHAY BO DU LIEU: DEMO|NCKH`.

## 3. Ngưỡng kiểm chứng

Sau bước (2), `create-demo-dbs.ps1` tự kiểm tra:

| Hạng mục                                            | Ngưỡng                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| Số bảng `public` mỗi CSDL demo                      | **bằng đúng** CSDL NCKH tương ứng (14/14 khớp)                                 |
| Dòng trong mọi bảng nghiệp vụ của demo              | `0`, ngoại lệ duy nhất `delivery_option_configs` = **3** (SAVER/FAST/PRIORITY) |
| `mythfood_demo_order.orders`                        | `0`                                                                            |
| `mythfood_demo_identity.users`                      | `0` (trước khi seed)                                                           |
| `mythfood_order.orders` / `mythfood_identity.users` | **không đổi** so với `counts-before.txt` của bản sao lưu                       |

Sau bước (3), `use-db.ps1` báo: 14/14 container `running`, 14/14 port mở
(`3001…3015`), `GET /api/v1/orders` không token trả **401**.

**Quy tắc "rỗng"** — script chỉ **bắt buộc rỗng** với CSDL vừa tạo/clone trong
chính lần chạy đó. CSDL đã có từ lần trước (đã seed demo) được **giữ nguyên** và chỉ
liệt kê ra dạng thông tin, để chạy lại script không làm mất dữ liệu demo:

```text
  --  CSDL demo co san tu lan truoc (giu nguyen, KHONG bi xoa):
      mythfood_demo_identity.users = 21 dong
      mythfood_demo_wallet.wallets = 1 dong
  ok  DB vua tao trong lan nay deu rong
```

Cần chứng minh cả 14 CSDL đều rỗng (bàn giao, CI) thì thêm `-RequireEmpty` — khi đó
script liệt kê chính xác bảng nào còn dòng và dừng với lỗi.

## 4. Danh mục script

| File                             | Việc                                                                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/db/backup-nckh.ps1`     | `pg_dump -Fc` 14 CSDL NCKH ra `D:\MyThFood\backups\nckh-<timestamp>\` + `counts-before.txt` + `RESTORE.md`                                                        |
| `scripts/db/init-demo-env.ps1`   | Sinh `.env.demo` từ `.env`: giữ nguyên `TAG`, đặt `DB_NAME_<SVC>=mythfood_demo_<svc>`                                                                             |
| `scripts/db/create-demo-dbs.ps1` | `CREATE DATABASE` + clone schema (`pg_dump -s \| psql`) + seed `delivery_option_configs`; có `-Reset` (xoá & tạo lại) và `-RequireEmpty` (bắt buộc cả 14 DB rỗng) |
| `scripts/db/use-db.ps1`          | `-Mode status\|demo\|nckh`: in trạng thái / tạo lại 14 container theo env file tương ứng                                                                          |
| `scripts/db/seed-demo.ps1`       | Seed bộ demo qua API: tài khoản test + admin (ví 100 triệu) + 7 nhà hàng + 10 tài xế                                                                              |

Các script cũ nhận thêm tham số (mặc định giữ nguyên hành vi cũ):

| Script                        | Tham số mới                                             |
| ----------------------------- | ------------------------------------------------------- |
| `scripts/create-admin.ps1`    | `-IdentityDb`, `-WalletDb`                              |
| `scripts/create-accounts.ps1` | `-IdentityDb`                                           |
| `scripts/setup-test-env.ps1`  | `-IdentityDb` (đăng ký trùng không còn làm chết script) |
| `scripts/wait-ready.ps1`      | `-DbEnv nckh\|demo` (cổng 2 kiểm tra đúng bộ CSDL)      |

`seed-demo.ps1` **từ chối chạy** nếu phát hiện bất kỳ container nào còn trỏ vào
`mythfood_*` (bộ NCKH) — chống ghi nhầm dữ liệu nghiên cứu.

## 5. Lưu ý vận hành

- `.env.demo` bị `.gitignore` chặn (`.env.*`) vì chứa secret. Máy mới clone về phải
  chạy `init-demo-env.ps1` trước.
- Harness nghiên cứu (`scripts/research/*`, `k6/*`) đọc `.env` → **chỉ chạy khi ở
  `-Mode nckh`**. Muốn đo trên demo thì tạo env file riêng, đừng sửa `.env`.
- Dữ liệu demo dùng chung Redis; nếu thấy cache cũ sau khi chuyển bộ, xoá cache:
  `docker exec mythfood-redis redis-cli FLUSHDB` (chỉ ảnh hưởng cache, không ảnh hưởng CSDL).
- Container giữ nguyên image đã pin trong env file; đổi `TAG` trong `.env` hoặc
  `.env.demo` rồi chạy lại `use-db.ps1` nếu cần đổi version.
- Seed demo là **idempotent**: chạy lại `seed-demo.ps1` không tạo trùng tài khoản
  (đăng ký trùng được bỏ qua, ví admin được nạp lại về 100.000.000 VND).

## 6. Khôi phục NCKH từ bản sao lưu

```powershell
# Xem hướng dẫn chi tiết trong thư mục sao lưu
Get-Content D:\MyThFood\backups\nckh-<timestamp>\RESTORE.md

# Khôi phục 1 CSDL (ví dụ order) — chỉ làm khi thực sự cần
docker cp D:\MyThFood\backups\nckh-<timestamp>\mythfood_order.dump mythfood-postgres:/tmp/order.dump
docker exec mythfood-postgres pg_restore -U mythfood -d mythfood_order --clean --if-exists /tmp/order.dump
```

## 7. Xử lý sự cố

| Hiện tượng                                        | Nguyên nhân / cách xử lý                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Thieu CSDL demo: ...` khi chuyển `-Mode demo`    | Chưa chạy `create-demo-dbs.ps1` (hoặc đã `-Reset` mà chưa tạo lại)                                                 |
| `wallet-service` restart liên tục                 | CSDL demo chưa tồn tại (`synchronize: false`) → chạy `create-demo-dbs.ps1`                                         |
| Ví admin hiển thị 0 dù đã seed                    | Chạy lại `.\scripts\db\seed-demo.ps1` (nạp lại 100.000.000 VND, idempotent)                                        |
| `-Mode status` báo `TRON LAN`                     | Có container còn trỏ bộ cũ (bị `docker compose up` bằng sai env file) → chạy lại `use-db.ps1 -Mode <bộ muốn dùng>` |
| Chạy lại `use-db.ps1` mà vẫn `Che do: NCKH`       | Gọi không tham số = `-Mode status` (chỉ xem). Phải dùng `use-db.ps1 -Mode demo`                                    |
| Số bảng demo ≠ NCKH                               | Schema NCKH vừa đổi (service khác migrate) → `create-demo-dbs.ps1 -Reset`                                          |
| `create-demo-dbs.ps1` báo "con du lieu nghiep vu" | CSDL demo đã được seed trước đó; nếu chỉ muốn dọn sạch thì thêm `-Reset`, còn không thì bỏ qua thông báo này       |
| `docker compose` in cảnh báo đỏ ra stderr         | Bình thường (PowerShell 5.1 coi stderr của lệnh native là lỗi), không phải lỗi chạy                                |
