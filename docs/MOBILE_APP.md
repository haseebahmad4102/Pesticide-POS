# Mobile web app (sales and Khata on your phone)

```
Shop computer  <-- internet -->  Supabase (your cloud project)  <-->  Phone (web app on GitHub Pages)
```

- The shop computer is the master copy. Billing keeps working with no internet.
- The computer syncs every 30 seconds **while the program is open and online**.
- On the phone you can see sales and Khata balances, add a Khata customer and receive money.
- Anything done on the phone shows as **Waiting for shop computer** until the computer picks it up.
  A payment larger than the balance at that moment is refused and shown on the phone.

## 1. Supabase (once)

1. Create a free account and a new project at <https://supabase.com>.
2. Open **SQL Editor**, paste all of [`supabase/setup.sql`](../supabase/setup.sql) and press **Run**.
3. Under **Authentication**, turn **off** new user sign-ups.
4. Under **Authentication > Users**, add two users (tick auto confirm), each with a strong password:
   one for the shop computer and one for your phone.
5. In the SQL Editor, run these with your two email addresses:

   ```sql
   insert into public.pos_members select id, 'shop'  from auth.users where email = 'SHOP-PC-EMAIL';
   insert into public.pos_members select id, 'phone' from auth.users where email = 'PHONE-EMAIL';
   ```

6. From the project's API settings, copy the **Project URL** and the **publishable** (or **anon**) key.
   Never use the `secret` / `service_role` key in either app.

## 2. Shop computer

Install the latest version, sign in as admin, open **Settings > Mobile app (cloud sync)**, enter the
URL, key and the **shop** user's email and password, then press **Connect**. The password is not
saved; only an encrypted sign-in token is kept on that Windows account.

## 3. Publish the phone app on GitHub Pages (once)

Build it (already built if the folder `mobile/dist` exists):

```powershell
npm run build:mobile
```

1. Create a free account at <https://github.com> and a new **public** repository, for example `khata`.
2. Use **Add file > Upload files** and drag in everything **inside** `mobile/dist`
   (including the `assets` folder). Commit.
3. Open **Settings > Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, Save.
4. After a few minutes the app is at `https://YOUR-NAME.github.io/khata/`.

Only upload the contents of `mobile/dist`. It holds no shop data, no passwords and no source code
of the desktop program. **Never upload the database, `dev-data`, backups or the whole project.**

Optional: to avoid typing the URL and key on the phone, put them in `config.json` before uploading.
They are then publicly visible; the data stays protected by sign-in, so sign-ups must be off (step 1.3).

## 4. Phone

Open the address, enter the URL and key if asked, and sign in with the **phone** user. In the browser
menu choose **Add to Home screen** to use it like an app. The button at the top switches English / Urdu.

Phones normally do not have Jameel Noori Nastaleeq, so the phone shows its own Urdu font.

## Cloud backup of the database

1. Once, in the Supabase **SQL Editor**, run all of [`supabase/backup.sql`](../supabase/backup.sql).
2. In the POS, after connecting, **Settings > Back up now** uploads the whole database to private storage.
   One copy is kept per day (pressing again updates today's copy); the newest 30 are kept.
3. **Save to a file (USB)** still makes a local file, which also works without internet.

Nothing is uploaded until you press the button, so press it at closing time every day.
The file holds all shop data, including user accounts (passwords are stored only as hashes).
Anyone who knows the shop user's email and password can download it, so use a strong password.

**New computer after damage:** install the program, sign in as `admin` / `admin123` and set a
password, connect under **Mobile app (cloud sync)** with the same URL, key and shop user, then use
**Settings > Restore from cloud**, pick the newest good date, and sign in with your old password.
Keep the URL, key and email written down somewhere away from the computer.

## Good to know

- Sales of the last 90 days are copied to the cloud; Khata history is copied in full.
- Customer names, phone numbers, balances and sales are stored on Supabase's servers.
- Free Supabase projects are paused after a period without activity; resume it from the dashboard.
- Lost phone: in Supabase, delete the phone user (or its row in `pos_members`) and make a new one.
- After restoring a backup on the computer, the cloud copy is replaced automatically and any phone
  entry still waiting is refused, so enter it again.
- **Disconnect** stops syncing but leaves the cloud copy; delete the project to remove it.

## اردو: فون پر استعمال

1. ویب ایپ کھولیں اور فون والے ای میل اور پاس ورڈ سے لاگ ان کریں۔
2. **فروخت** میں آج، کل، ۷ دن یا ۳۰ دن کی فروخت دیکھیں۔
3. **کھاتہ** میں **گاہک شامل کریں** سے نیا گاہک بنائیں۔
4. گاہک کھول کر رقم لکھیں اور **رقم وصول کریں** دبائیں، پھر تصدیق کریں۔
5. **دکان کے کمپیوٹر کا انتظار** کا مطلب ہے کہ کمپیوٹر پر پروگرام کھولیں اور انٹرنیٹ چالو رکھیں۔
