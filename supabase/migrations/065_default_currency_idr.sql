-- 065: mata uang bawaan Rupiah. Akun lama yang masih USD (tanpa deal) ikut diganti.
ALTER TABLE accounts ALTER COLUMN default_currency SET DEFAULT 'IDR';
UPDATE accounts SET default_currency = 'IDR' WHERE default_currency = 'USD'
  AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.account_id = accounts.id);
