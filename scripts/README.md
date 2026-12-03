# scripts/ — cách nạp script SQL (đọc trước khi chạy)

## ⚠ Không dùng `Get-Content | docker exec`

```powershell
# SAI — làm hỏng tiếng Việt trong DB
Get-Content -Raw scripts\fix-x.sql | docker exec -i mythfood-postgres psql -U mythfood -d postgres
```

Windows PowerShell 5.1 mã hoá luồng stdin của lệnh native theo `$OutputEncoding`,
mặc định là **ASCII**. Mọi ký tự ngoài ASCII (ồ, ề, ỷ, đ, →, —) bị thay bằng `?`
**trước khi** tới Postgres, nên DB lưu `B?i th??ng ph? ship...` — đúng lỗi chữ
của đơn `883f25a8` (đã sửa bằng `fix-mojibake-utf8.sql`).

## ✅ Hai cách nạp đúng (byte-safe)

```powershell
# Cách 1 — cmd type chuyển nguyên byte
cmd /c "type scripts\fix-x.sql | docker exec -i mythfood-postgres psql -U mythfood -d postgres -v ON_ERROR_STOP=1"

# Cách 2 — copy file vào container rồi psql -f
docker cp scripts\fix-x.sql mythfood-postgres:/tmp/fix-x.sql
docker exec -i mythfood-postgres psql -U mythfood -d postgres -v ON_ERROR_STOP=1 -f /tmp/fix-x.sql
```

Cách 3 (nếu buộc phải dùng PowerShell pipe): đặt `$OutputEncoding` trước khi pipe.

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding UTF8 scripts\fix-x.sql | docker exec -i mythfood-postgres psql ...
```

Lưu ý: dữ liệu do **ứng dụng** ghi (TypeORM, driver UTF-8) không bao giờ bị lỗi
này — chỉ dữ liệu do script `.sql` sinh ra.

## Kiểm tra sau khi chạy

```powershell
cmd /c "type scripts\verify_money_invariants.sql | docker exec -i mythfood-postgres psql -U mythfood -d mythfood_wallet -v ON_ERROR_STOP=1"
```

Kỳ vọng: cả 7 kiểm tra trả **0 dòng**.

Nếu nghi ngờ mất dấu, quét nhanh:

```sql
SET client_encoding = 'UTF8';
SELECT count(*) FROM wallet_transactions WHERE description LIKE '%?%';
SELECT count(*) FROM cases WHERE "resolutionNote" LIKE '%?%';
SELECT count(*) FROM case_timeline WHERE note LIKE '%?%';
SELECT count(*) FROM penalties WHERE reason LIKE '%?%';
```

## Danh mục script

| File                                      | Việc                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env-to-vps.ps1`                          | Sinh `.env` (+ 4 `apps/*/.env.production`) cho VPS từ `.env` máy dev rồi `scp` lên: `-DryRun` xem trước, `-RotateSecrets` sinh secret mới, `-Deploy` chạy luôn |
| `fix-a13aae84-second-case.sql`            | Mở khoá escrow treo + huỷ bút toán bồi thường ảo của CASE-2026-000002                                                                                          |
| `fix-883f25a8-late-delivery-ship-fee.sql` | Đưa đơn giao trễ về đúng chính sách "chỉ hoàn 100% phí ship"                                                                                                   |
| `fix-mojibake-utf8.sql`                   | Sửa chữ tiếng Việt bị `?` do nạp SQL qua PowerShell pipe                                                                                                       |
| `seed-admin-wallet.sql`                   | Nạp 100.000.000 VND vào ví admin (`PLATFORM_DEFAULT` / `PLATFORM`)                                                                                             |
| `verify_money_invariants.sql`             | 7 bất biến tiền (số dư = sổ, escrow treo, nợ khấu trừ, …)                                                                                                      |
| `db/cleanup-test-users.ps1`               | Dọn user rác (Kong Smoke / CD Smoke, tuỳ chọn seed research) + profile/ví mồ côi; mặc định dry-run, thêm `-Apply` mới xoá                                      |
| `db/backup-nckh.ps1`                      | Sao lưu 14 CSDL NCKH (`pg_dump -Fc`) + số liệu đối chiếu + `RESTORE.md`                                                                                        |
| `db/init-demo-env.ps1`                    | Sinh `.env.demo` (TAG pin, `DB_NAME_<SVC>=mythfood_demo_<svc>`)                                                                                                |
| `db/create-demo-dbs.ps1`                  | Tạo 14 CSDL demo rỗng: clone schema từ NCKH (chỉ đọc) + seed `delivery_option_configs`                                                                         |
| `db/use-db.ps1`                           | `-Mode status\|demo\|nckh` — chuyển backend giữa hai bộ CSDL bằng 1 lệnh (không tham số = `status`, chỉ xem)                                                   |
| `db/seed-demo.ps1`                        | Seed bộ demo qua API: tài khoản test + admin (ví 100 triệu) + nhà hàng/tài xế mẫu                                                                              |

## Hai bộ dữ liệu NCKH / DEMO

Quy trình đầy đủ: [`docs/DB_DEMO.md`](../docs/DB_DEMO.md).

```powershell
.\scripts\db\backup-nckh.ps1          # 0. sao lưu NCKH
.\scripts\db\init-demo-env.ps1        # 1. sinh .env.demo
.\scripts\db\create-demo-dbs.ps1      # 2. tạo 14 CSDL demo rỗng
.\scripts\db\use-db.ps1 -Mode demo    # 3. chạy trên demo
.\scripts\db\seed-demo.ps1            # 3b. (tuỳ chọn) tài khoản demo
.\scripts\db\use-db.ps1 -Mode nckh    # 4. quay về NCKH
```

Các script cũ nhận thêm `-IdentityDb` / `-WalletDb` (mặc định vẫn là `mythfood_*`),
`wait-ready.ps1` nhận thêm `-DbEnv nckh|demo`.
