# Mahakal Aarti Auto-Booker (Chrome / Edge Extension)

A Manifest V3 browser extension for automating slot monitoring, visitor detail autofill (1 to 5 visitors), photo upload, and form submission on the Shri Mahakaleshwar Jyotirlinga portal (`shrimahakaleshwar.mp.gov.in`).

## Supported Services & Opening Windows
- **Tatkal Bhasmaarti** (`8:00 AM` daily) — Name, Face Photo, Relationship, ID Proof Type & Number
- **Sandhya Aarti** (`12:00 PM` daily) — Name, Face Photo, Age, Gender, ID Proof Type & Number
- **Shayan Aarti** (`4:00 PM` daily) — Name, Face Photo, Age, Gender, ID Proof Type & Number

## Installation (Developer Mode)
1. Clone or download this repository.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `mahakal-auto-booker` folder.
5. Pin **Mahakal Aarti Auto-Booker** to your browser toolbar.

## Usage
1. Log in to `shrimahakaleshwar.mp.gov.in` via OTP before the booking window opens.
2. Open the extension popup, select the Aarti type and number of visitors (1–5), fill in visitor details and photos, and click **Save Details**.
3. Click **Start Auto-Booker** a few minutes before the slot opens. The extension will monitor the window, refresh when unlocked, autofill all fields, and stop once the payment screen loads.