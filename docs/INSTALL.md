# Installation Guide / انسٹالیشن گائیڈ

## A. Shop PC (using the installer)

Requirements: Windows 10 or 11 (64-bit), 4 GB RAM, 500 MB free disk.

1. Run `Pesticide POS Setup 1.0.0.exe` (created in the `release` folder, see section B).
2. The installer is not code-signed, so Windows SmartScreen may warn. Choose **More info → Run anyway**
   only for an installer you built yourself or received from someone you trust.
3. Start **Pesticide POS** from the desktop.
4. Sign in with `admin` / `admin123` and set your own password.
5. Open **Settings** and enter the shop name, address, phone, NTN and printers.
6. Optional: on the empty Dashboard choose **Load sample data** to practise. Sample data cannot be removed
   selectively, so practise before entering real data, then delete the data folder (see below) to start clean.

### Where your data is

`%APPDATA%\Pesticide POS\data\pos.db` (automatic daily backups are in the `backups` folder beside it).
Uninstalling does not delete it. Copy backups to a USB drive regularly: a backup on the same disk does
not protect against disk failure or theft.

### Urdu keyboard

Windows **Settings → Time & language → Language & region → Add a language → اردو (پاکستان)**.
Switch keyboards with **Windows + Space**. The Jameel Noori Nastaleeq font is bundled with the application.

### Printers

1. Install the printer's Windows driver first.
2. In **Settings → Printing** choose a method:
   * **Windows printer driver**: works with any printer, including USB thermal printers.
   * **ESC/POS (USB, installed printer)**: sends raw commands to the selected printer. Fast, supports cut
     and cash drawer.
   * **ESC/POS (network printer)**: enter the printer's IP address (port is normally 9100).
3. Choose 80 mm or 58 mm paper and press **Test print**.

Urdu is printed on ESC/POS printers as a picture, so no Urdu support is needed in the printer.

### Barcode scanner and labels

Use any USB scanner in "keyboard" mode that sends **Enter** after the code (the usual factory setting).
Barcode labels are laid out as 50 × 30 mm, one label per page.

## B. Building from source (developer)

Requirements: Windows 10/11, Node.js 20 or newer, and one C++ toolchain:

* **Portable (no admin rights)**, needs Python 3:

```powershell
python -m venv tools\venv
```
```powershell
tools\venv\Scripts\python.exe -m pip install ziglang cmake ninja
```

* or **Visual Studio 2022** with "Desktop development with C++" and CMake.

Third-party sources expected in `backend/third_party/`:

| File | From |
|---|---|
| `sqlite/sqlite3.c`, `sqlite/sqlite3.h` | sqlite.org amalgamation 3.50.4 |
| `nlohmann/json.hpp` | github.com/nlohmann/json release 3.12.0 |

The Urdu font must be at `public/fonts/JameelNooriNastaleeq.ttf`. Check the font's licence terms before
distributing the installer to others.

Build, test and run:

```powershell
npm install
```
```powershell
npm run test:backend
```
```powershell
npm run build
```
```powershell
npm start
```

Create the Windows installer (output in `release\`; the first run downloads packaging tools):

```powershell
npm run dist
```

Development with live reload:

```powershell
npm run dev
```

## C. Moving to a new PC

1. Old PC: **Settings → Back up now**, save to a USB drive.
2. New PC: install, sign in, **Settings → Restore from backup**.
3. Sign in again with the users and passwords from the old PC.

## D. Troubleshooting

| Problem | Solution |
|---|---|
| "The application service is not responding" | Restart the program. Check that antivirus did not quarantine `pos-backend.exe`. |
| Account locked | Wait 5 minutes. |
| Admin password forgotten | There is no back door. Ask another admin to reset it. Keep a second admin account. |
| Thermal print is blank or garbled | Use **Windows printer driver** mode, or check the printer really supports ESC/POS. |
| Urdu shows in a plain font | Reinstall; check the font file was present when building. |
