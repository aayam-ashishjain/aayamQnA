# ADSQuizMaster (`aayamQnA` Pro v3)

Commercial-ready live Q&A, 7-format polling, and hands-free Auto-Quiz platform built on **Angular 18 (Cloudflare Pages)** + **Express & Socket.IO (Render)** + **Turso (libSQL)**.

## Server-Enforced Tier Limits
- **Free Starter (₹0):** 50 live concurrent participants, 2 active rooms, 3 polls/quiz questions per room.
- **7-Day Event Pass (₹999):** 150 live participants, 3 active rooms, 100 polls/room, Q&A Pre-Moderation, Auto-Quiz, Bulk CSV Import, All CSV Exports, Branding, Passcode Lock, 2 Co-Hosts, Scale & Ranking polls.
- **Trainer Monthly (₹499) / Annual (₹4,499):** 150 live participants, 25–100 active rooms, all Pro features.
- **Business (₹25,000/yr):** 500 live participants, 500 rooms, 10 Co-Hosts.

## Generate a Single-Use UPI/Invoice License Key (Admin API)
```bash
curl -X POST https://aayamqna.onrender.com/api/admin/licenses   -H "Content-Type: application/json"   -H "x-admin-secret: YOUR_ADMIN_SECRET"   -d '{"planCode":"event_pass","note":"Client UPI Ref 419283"}'
```

## Suspend an Abusive Account
```bash
curl -X POST https://aayamqna.onrender.com/api/admin/hosts/suspend   -H "Content-Type: application/json"   -H "x-admin-secret: YOUR_ADMIN_SECRET"   -d '{"email":"abuser@example.com","suspended":true}'
```
