# 🏖️ Mobile Leave Management System

A production-ready, cross-platform Mobile Leave Management application built for Android and iOS using **React Native (Expo SDK 58, TypeScript)** and **Firebase (Authentication, Cloud Firestore & Cloud Storage)**. Designed with an ultra-fluid Modern Indigo & Slate design language, high contrast Light/Dark modes, and smooth 60fps micro-interactions powered by `react-native-reanimated` and `react-native-svg`.

---

## 🚀 Key Features

### 1. Dual-Role Experience (Stored in Firestore User Profiles)
- **Employee Experience (`role: 'employee'`)**:
  - **Animated Home Dashboard**: Circular SVG progress rings showing remaining vs. used leave balances for Annual, Sick, Casual, and Unpaid leave.
  - **Upcoming Time Off Banner & Company Holidays Strip**: Real-time listing of scheduled corporate holidays and the user's next approved time off.
  - **Quick Apply Leave Modal/Screen**:
    - Interactive leave type selection cards.
    - Range picker powered by `react-native-calendars`.
    - **Automatic Working-Days Calculation**: Automatically excludes weekends (Saturdays & Sundays) and official company holidays.
    - **Half-Day Toggle**: Supports 1st Half (Morning) and 2nd Half (Afternoon) requests (0.5 day).
    - **Real-Time Balance Guard**: Blocks submission if requested days exceed remaining balance.
    - Supporting document attachment picker (`expo-document-picker`).
  - **Leave History & Detailed Tracking**: Segmented filter tabs (`All`, `Pending`, `Approved`, `Rejected`) with full approval timeline, manager remarks, and cancel option for pending requests.
  - **Team Availability Calendar**: Interactive monthly schedule displaying colleagues from the same department on leave.

- **Manager Experience (`role: 'manager'`)**:
  - **Approval Queue Tab**: Live feed of pending team leave requests sorted by urgency.
  - **Smart Conflict Detection**: Highlights requests where 2 or more team members from the same department have overlapping leave dates.
  - **Atomic Firestore Transactions**: One-tap Approve or Reject actions with custom remarks. Deducts used days and clears pending counts atomically in `leave_balances`.

### 2. Multi-Mode Architecture (Production Firebase + Instant Demo Fallback)
- **Production Mode**: Seamlessly binds to Firebase Auth & Cloud Firestore with real-time `onSnapshot` listeners and `runTransaction` safety.
- **Out-of-the-Box Demo Mode**: If Firebase keys are not provided (or `EXPO_PUBLIC_DEMO_MODE=true`), the app automatically boots with seeded local state:
  - 1-Tap Login as **Sarah Connor** (Employee, Senior Mobile Engineer).
  - 1-Tap Login as **Alex Vance** (Manager, VP of Engineering).
  - Pre-seeded leave requests with built-in scheduling conflicts.
  - Live "Reset Demo Data / Seed Cloud Firestore" button in Profile settings.

---

## 📱 Tech Stack & Libraries

- **Core Framework**: React Native (Expo SDK 58, React 19, TypeScript)
- **Navigation**: React Navigation v7 Native Stack + Bottom Tabs
- **Backend & Auth**: Firebase JS SDK v10+ (Firebase Auth & Cloud Firestore)
- **Animations & UI**:
  - `react-native-reanimated` (Fluid spring physics, staggered entry transitions)
  - `react-native-svg` (Animated circular balance KPI rings)
  - `lucide-react-native` (Modern icon set)
  - `expo-linear-gradient` & `expo-blur`
  - `expo-haptics` (Tactile feedback on date selections, submissions, and approvals)
  - `react-native-calendars` (Range selection and team availability marks)
- **Forms & State**:
  - `zustand` (User session & active role store)
  - `react-hook-form` + `zod` (Strict schema validation)

---

## 🗄️ Cloud Firestore Data Schema

```
users/{uid}
├── uid: string
├── fullName: string
├── email: string
├── role: 'employee' | 'manager'
├── department: string
├── designation: string
├── avatarUrl?: string
├── managerId?: string
└── createdAt: string (ISO)

leave_balances/{uid}
├── userId: string
├── year: number
├── annual: { total: number, used: number, pending: number }
├── sick: { total: number, used: number, pending: number }
├── casual: { total: number, used: number, pending: number }
├── unpaid: { used: number }
└── updatedAt: string (ISO)

leave_requests/{requestId}
├── id: string
├── userId: string
├── userName: string
├── userAvatar?: string
├── department: string
├── leaveType: 'annual' | 'sick' | 'casual' | 'unpaid'
├── startDate: string (YYYY-MM-DD)
├── endDate: string (YYYY-MM-DD)
├── isHalfDay: boolean
├── halfDayPeriod?: 'first_half' | 'second_half'
├── totalDays: number
├── reason: string
├── attachmentUrl?: string
├── attachmentName?: string
├── status: 'pending' | 'approved' | 'rejected' | 'cancelled'
├── managerId?: string
├── managerName?: string
├── managerComment?: string
├── hasConflict?: boolean
├── conflictingUsers?: string[]
├── createdAt: string (ISO)
└── reviewedAt?: string (ISO)

company_holidays/{holidayId}
├── id: string
├── title: string
├── date: string (YYYY-MM-DD)
├── isOptional?: boolean
└── description?: string
```

---

## ⚙️ Setup & Execution

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Firebase (Optional - Demo mode works out-of-the-box)
Create a `.env` file in the project root:
```env
EXPO_PUBLIC_FIREBASE_API_KEY=your_api_key
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
EXPO_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
EXPO_PUBLIC_FIREBASE_APP_ID=your_app_id
EXPO_PUBLIC_DEMO_MODE=false
```

### 3. Deploy Security Rules
Deploy the included [`firestore.rules`](./firestore.rules) using the Firebase CLI:
```bash
firebase deploy --only firestore:rules
```

### 4. Run the Application
```bash
# Start development server
npx expo start

# Run directly on Android Emulator / Device
npx expo start --android

# Run directly on iOS Simulator (macOS only)
npx expo start --ios

# Run on Web browser
npx expo start --web
```

---

## 🧪 Verification & Diagnostics

- **Type Check**: `npx tsc --noEmit` (Verified: 0 errors)
- **Expo Diagnostics**: `npx expo-doctor` (Verified: 20/20 checks passed)


---

# 📖 Complete User Guide (Mobile App & Web App)

This guide covers every workflow across the **Mobile App** (Android, iOS & Web at `http://localhost:8081`) and the companion **Attendance System Web Dashboard** (`http://localhost:8088`), synchronized in real time via Cloud Firestore.

## 1. User Roles & Permissions Overview

| Role | Web App Access | Mobile App Access | Key Capabilities |
| :--- | :--- | :--- | :--- |
| **Super Admin / Admin** | Full access | Full access | System Settings, Licensing, Cloud Sync, RBAC Matrix, Departments & Approvers, Leave Policies, Bulk Delete, Overrides |
| **Manager** | Operations & Reports | Org-wide view | Reports, Team Calendar (all departments), Leave Pipeline, Work Cover overlap override |
| **Stage 1 Approver** | Assigned Dept Approvals | Assigned Dept Approvals | Approve/Reject Stage 1 (`Pending`) requests for assigned department(s). Own leave requests bypass Stage 1 straight to Stage 2 |
| **Stage 2 Confirmer** | Assigned Dept Confirmations | Assigned Dept Confirmations | Final Confirm/Reject (`Awaiting Confirmation`) requests; triggers final leave balance deduction |
| **Staff Member** | Personal / Restricted | Personal + Own Department | Apply for leave, view own balances & biometric attendance, view own department & Work Cover duties |

## 2. End-to-End Leave & Work Cover Workflow

```mermaid
flowchart TD
  A["Employee Applies for Leave<br/>(Web or Mobile)"] --> B{"Work Cover Policy<br/>on Leave Type"}
  B -- "Mandatory" --> C["Must select Work Cover Person<br/>(Own Dept first + Search)"]
  B -- "Optional" --> D["Optional Work Cover selection"]
  B -- "Not Required" --> E["Work Cover hidden"]
  C --> F{"Applicant is Stage 1<br/>Approver?"}
  D --> F
  E --> F
  F -- "No (Regular Staff)" --> G["Status: PENDING<br/>Notifies Stage 1 Approver + Work Cover"]
  G --> H["Stage 1 Approves"]
  H --> I["Status: AWAITING CONFIRMATION<br/>Notifies Stage 2 Confirmer"]
  F -- "Yes (Stage 1 Approver)" --> J["Stage 1 Bypassed<br/>Straight to AWAITING CONFIRMATION"]
  J --> I
  I --> K["Stage 2 Confirms"]
  K --> L["Status: APPROVED<br/>Balance Deducted & Synced"]
```

**Key Built-In Business Rules:**
- **No Self-Approval**: No user can approve or confirm their own leave request.
- **Stage 1 Approver Direct-to-Stage-2**: When a Stage 1 Approver applies for leave, Stage 1 is automatically marked **Skipped** and the request routes straight to the **Stage 2 Confirmer** (or Admin/Manager fallback if no Stage 2 Confirmer is assigned).
- **Work Cover Same-Day Protection**: An employee assigned as **Work Cover** on an active leave cannot apply for leave on overlapping dates themselves — only a **Manager or Admin** can submit overlapping leave on their behalf.

## 3. Mobile App Guide

### 3.1 First Launch, Intro Video & Sign-In
- **App Intro Video**: On first launch (after the splash screen), a short 9:16 intro video (`assets/videos/app-intro.mp4`) plays automatically, ending with the organization's official app logo (`assets/splash-logo.png`) reveal.
  - Use the top-left **Sound On / Sound Off** pill to toggle audio.
  - Tap **Skip Intro** or **Get Started** anytime to jump straight into the app.
  - Replay anytime from **Profile → Watch App Intro Video**.
- **Sign In**: Log in using your enrolled Email / Fingerprint ID and PIN (configured under Web → *System Settings → User Management & Security → Mobile App Users Management*).

### 3.2 Dashboard
- **Leave Balance Rings**: Real-time circular progress cards for Casual, Medical/Sick, and other allocated leave types (available, used, and pending days), plus quota-free badges (Duty, Comp-Off). Pull down to refresh anytime.
- **Biometric Attendance**:
  - **Live Full-Day Cover Time Countdown**: Appears automatically after your first biometric check-in punch of the day, showing live `HH:MM:SS` remaining, progress bar, check-in time, target full-day checkout time (including late cover rules), and a **Sound On / Muted** toggle. Plays a completion chime + notification when finished, and automatically **disappears** after your check-out punch or on a new day.
  - **Daily View**: Recent daily check-in, check-out, worked duration, and status cards.
  - **Monthly View (Double-Tap `Daily`)**: Double-tap the **`Daily`** tab pill to view the current month's attendance summary (**Present**, **Full Day**, **Grace/Half**, **Total Hrs**) and compact table (`DATE | IN | OUT | HRS | STATUS`). **Swipe right** (or tap **‹ Prev**) for the previous month; **swipe left** (or tap **Next ›**) to move forward.
  - **Logs View**: Tap **`Logs`** to inspect raw biometric terminal punches.

### 3.3 Applying for Leave (`Apply` Tab)
1. **Select Leave Type** and **Pick Dates** (weekends & holidays excluded automatically; Half-Day toggle supported).
2. **Select Work Cover Person** (shown when Leave Type policy is `Optional` or `Mandatory`): opens a searchable picker listing **your own department members first**, followed by **Other Departments**.
3. **Stage 1 Approver Direct-to-Stage-2 Notice**: Stage 1 Approvers see a confirmation banner that their request routes directly to Stage 2 Confirmation.
4. Enter **Reason**, optionally attach a supporting document, and tap **Submit Leave Request**.

### 3.4 Leave History, Approvals & Notifications
- **My Leaves (`Leaves` Tab)**: Displays status, **Leave Type**, **`Work Cover: <Name>`** badge, **2-Stage Approval Stepper** (including `Skipped → Direct to Stage 2`), and **Cancel Request** for pending or unconfirmed Stage-1-bypassed requests.
- **Approvals (`Approvals` Tab)**: Shows **Leave Type** badge, **Work Cover** person, **Team Conflict** warnings, **AI Assistant** recommendation, and Stage 1 Approve / Stage 2 Confirm / Reject actions.
- **Notification Bell (Top Header — All Users)**: Combined badge count for **Approval Requests** and **Work Cover Assignments**, with live in-app banner + sound/haptic alerts whenever a colleague nominates you as Work Cover.

### 3.5 Departments & Team (`Team` Tab)
- **My Dept / Departments**: Staff members see only **their own department** (`My Dept`); Managers/Admins see all departments.
- **Schedule**: Interactive calendar showing colleagues on leave and their **Work Cover** person.
- **Cover (`Work Covered For`)**: Dedicated tab listing all active leaves where you are covering duties (Managers/Admins can toggle **By Me** vs **All Team**).
- **Staff**: Searchable directory (own department for staff; org-wide for managers/admins).

### 3.6 Profile & Updates (`Profile` Tab)
- Switch Light/Dark themes, tap **Watch App Intro Video** to replay the intro, or **Check for App Updates** for in-app APK updates.

## 4. Attendance System Web App Guide (`http://localhost:8088`)

- **Biometric Terminals (`Device / Terminals`)**: Supports ZKTeco SpeedFace IP/Port (`4370`) and **Comm Key (`CMD_AUTH`)**, Test Connection, and automatic stale-sync lock recovery.
- **Leave Management**:
  - **Leave Requests**: 2-stage approvals, Work Cover Person badges, Stage 1 bypass timeline, and **Bulk Select & Delete** (`🗑️ Delete Selected (N)`) with automatic balance refunds to SQLite & Firestore.
  - **Departments, Members & Approvers**: KPI summary strip, inline **`+ Assign Members to Department`** bulk assignment panel, full member rosters per department, and 1-click **`⇄ Move to...`** inline member re-assign.
  - **Employee Leave Balances**: Yearly roll-forward and manual adjustments with instant single-employee sync to Firestore.
  - **Leave Policies & Categories**: Configure **Work Cover Person Policy** (`Optional` / `Mandatory` / `Not Required`) per Leave Type and **Push to Cloud**.
- **Categorized System Settings**: Organized into 5 tabbed categories (**User Management & Security**, **Cloud Settings**, **Licensing & Organization**, **System Monitoring & Updates**, **Backup, Maintenance & Reset**) plus **View All**.
- **Backup & Zero-Loss Restore**:
  - **Full Backup**: Use **System Settings → Backup, Maintenance & Reset → System Backup & Snapshots** (`VACUUM INTO` live SQLite snapshot in `data/backups/attendance_backup_*.db`) and keep an off-machine copy of that `.db` file plus `data/credentials/firebase-service-account.json` (and `data/archives/` if cold-storage archiving is used).
  - **Zero-Loss Restore**: Stop `node server.js` → replace `data/attendance.db` with the backup `.db` → delete old `data/attendance.db-wal` and `data/attendance.db-shm` → restart `node server.js`.
  - **Note on Cloud Restore / JSON Export**: One-click **Restore from Firestore** restores settings, license, shifts, holidays, leave policies, employees, system users, and attendance from `fromDate` (it does **not** restore `leave_requests`, `leave_balances`, `departments`/approvers, `terminals`, or `employee_groups`). JSON export only covers 5 core tables and has no restore endpoint.

## 5. Quick Troubleshooting

| Issue | Resolution |
| :--- | :--- |
| **Balance edited on Web not showing on Mobile** | Ensure `node server.js` is running and Firebase Cloud Sync is connected; pull down to refresh on Mobile Dashboard. |
| **Cannot apply for leave on a specific date** | Check **Team → Cover** to see if you are assigned as Work Cover on that date. Ask a Manager/Admin for an override if needed. |
| **Work Cover dropdown is required / missing** | Configured per Leave Type under **Web → Leave Management → Leave Policies** (`Optional` / `Mandatory` / `Not Required`), then **Push to Cloud**. |
| **Intro video does not play in Expo Go** | `expo-video` uses native media modules; build a development or release APK via `eas build --profile development` or `npx expo run:android`. |
