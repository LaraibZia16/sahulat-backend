# Sahulat Platform — Architecture & Database Schema

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client ["Frontend (React + Vite + JSX + Tailwind CSS — Vercel SPA)"]
        Pub["Public Site (/, /about, /services, /contact, /faq, /track/:id)"]
        UI["Customer / Provider / Admin Workspaces + Profile + GSAP"]
        Ctx["AuthContext (JWT + Google GIS) + SocketContext + ToastContext"]
        API["Axios Client (JWT Bearer + Idempotency-Key)"]
        RT_Mode{"VITE_REALTIME_MODE"}
        SIO_C["Socket.IO Client (Local Dev)"]
        Poll_C["4s Visibility-Aware Axios Poller (Vercel Prod)"]
        Pub --> API
        UI --> Ctx
        Ctx --> API
        Ctx --> RT_Mode
        RT_Mode -- "socket" --> SIO_C
        RT_Mode -- "polling" --> Poll_C
    end

    subgraph Server ["Backend (Node.js + Express — Vercel Serverless api/index.js or Local index.js)"]
        GW["Helmet + CORS + Rate Limiters (Auth, Reset, Contact)"]
        AuthMW["JWT Auth (tokenVersion check) + RBAC + Ownership"]
        MulterMW["Multer Memory + Magic-Byte Validation"]
        Controllers["REST Controllers (Auth, Services, Providers, Bookings, Wallet, Reviews, Contact, Admin Reports)"]
        SM["Booking State Machine + Karachi Availability + ACID Wallet/Refunds"]
        SIO_S["Socket.IO Server (Local index.js Only — JWT Handshake + Verified Rooms)"]
        GW --> AuthMW --> Controllers
        GW --> MulterMW --> Controllers
        Controllers --> SM
        Controllers -. "Local Dev Events" .-> SIO_S
    end

    subgraph Storage ["Persistence & External Integrations"]
        Mongo["MongoDB Atlas (Cached Warm Connection, Mongoose Models & Transactions)"]
        Cloud["Cloudinary Private Provider Docs & User Avatars"]
        Google["Google OAuth ID Token Verifier"]
        SMTP["Gmail SMTP via Nodemailer (15m Single-Use Password Reset)"]
        DataPack["Portable backend/data/*.csv (Seed & Import)"]
        PDF["PDFKit + CSV Report Streamer"]
    end

    API -- "HTTPS REST /api/*" --> GW
    Poll_C -- "HTTPS GET /api/notifications" --> GW
    SIO_C <-- "WSS Authenticated Rooms (Local)" --> SIO_S
    Controllers --> Mongo
    Controllers --> Cloud
    Controllers --> Google
    Controllers --> SMTP
    Controllers --> PDF
    DataPack -. "importDataPack.js / seed.js" .-> Mongo
```

## 2. MongoDB Collections & Constraints

- **Users (`users`)**: `email` (unique normalized), `passwordHash` (`bcryptjs` cost 12, `select: false`), `authProvider` (`local | google`), `googleId` (unique sparse), `hasPassword`, `avatarUrl`, `avatarPublicId`, `address`, `role` (`Customer | Provider | Admin`), `area`, `preferredLanguage` (`English | Roman Urdu`), `resetPasswordTokenHash`, `resetPasswordExpiresAt`, `resetPasswordUsedAt`, `tokenVersion`.
- **ProviderProfiles (`providerprofiles`)**: `userId`, `serviceId`, `category`, `areasServed[]`, `yearsExperience`, `ratingAvg` (real review average, `0` when unreviewed), `reviewCount`, `verificationStatus` (`Pending | Verified | Rejected`), `rejectionReason`, `documents[]` (Cloudinary `type: 'authenticated'` signed URLs), `availability` (`timezone: 'Asia/Karachi'`, `weeklySchedule[0..6]`, `blockedDates[]`, `customDateSlots[]`).
- **Services (`services`)**: `serviceId` (unique `S001`–`S017`), `category`, `serviceName`, `minPricePkr`, `maxPricePkr`, `isPriorityCategory`.
- **Counters (`counters`)**: Atomic counter `_id: 'booking_2026'` for concurrency-safe `SH-2026-0001` tracking numbers.
- **Bookings (`bookings`)**: `trackingNumber` (unique), `customerId`, `providerProfileId`, `slotDateKey` (`YYYY-MM-DD` PKT), `timeSlot`, partial unique active-slot index on `(providerProfileId, slotDateKey, timeSlot)` where `status in ['Requested', 'Accepted', 'On the way', 'In Progress']`, `quotedPricePkr`, `cancellationFeePkr`, `status`, `paymentStatus`, immutable `statusHistory[]`.
- **Reviews (`reviews`)**: `bookingId` (unique — one review per `Completed` booking), `customerId`, `providerProfileId`, `serviceId`, `rating` (1–5), `comment`.
- **ContactMessages (`contactmessages`)**: `fullName`, `email`, `phone`, `category`, `trackingNumber`, `subject`, `message`, `userId` (optional), `status`.
- **Wallets & WalletTransactions (`wallets`, `wallettransactions`)**: Integer `balancePkr >= 0`, immutable ledger (`TopUp`, `Payment`, `Refund`), `isSimulated: true`.
- **Payments (`payments`)**: Unique `bookingId` + compound `{ customerId, idempotencyKey }` + `payloadFingerprint` SHA-256 hash; atomic ACID refunds.
- **Notifications (`notifications`)**: Persistent inbox (`isRead`, `readAt`, `relatedRoute`) with Socket.IO + 4s Axios polling sync.
- **HistoricalRecords (`historicalrecords`)**: Preserves 8,073 historical bookings and 5,088 historical payments from `backend/data/*.csv` separately from live records.
