# Telegram Book Bot — Render

## 1. Sozlash
`bot.js` faylini oching va yuqoridagi sozlamalarda:
- `TOKEN` qiymatiga BotFather bergan YANGI tokenni;
- `ADMIN_ID` qiymatiga Telegram ID raqamingizni yozing.

Tokenni ochiq GitHub repozitoriyga yubormang. Token oshkor bo'lsa, BotFather orqali yangilang.

## 2. Render sozlamalari
Render'da **Web Service** yarating va repozitoriyni ulang.

- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`

Docker kerak emas. Frontend/Vite build ham kerak emas. Bot Telegram ichida ishlaydi; web server faqat Render health check uchun.

## 3. Ma'lumotlarni saqlash
Render fayl tizimi deploy/restart vaqtida saqlanib qolmasligi mumkin. `users.json` va `cache.json` doimiy saqlanishi uchun Render Persistent Disk ulang va mount path'ni `/data` qiling. Disk ulanmasa, ma'lumotlar yo'qolishi mumkin.

## 4. Ishga tushirish
Deploy tugagach Render loglarida `[bot] Ishga tushdi: @...` yozuvini tekshiring. `/health` endpoint bot polling ishga tushgandagina HTTP 200 qaytaradi.


Eslatma: avval chatga yuborilgan token oshkor bo'lgan hisoblanadi. BotFather orqali `/revoke` qiling, yangi token oling va uni faqat o'zingiz `bot.js` ichiga kiriting. Yangi tokenni chatga yoki ochiq repozitoriyga yubormang.
