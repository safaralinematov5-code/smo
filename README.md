# SMO Coin — server (reklama sekundi + majburiy obuna)

## 1. Ishga tushirish
Node.js 18+ kerak. Paket o'rnatish shart emas.

    BOT_TOKEN=123:ABC ADMIN_TG_ID=SIZNING_TELEGRAM_ID ALLOWED_ORIGIN=https://sizning-domen.uz node server.js

HTTPS domen kerak (Render, Railway, VPS + nginx va h.k.).
Qo'shimcha: PORT, ADSGRAM_SECRET, ADSGRAM_REQUIRE=1, DB_FILE.

## 2. Majburiy obuna
1. `channels.json` ga kanallaringizni yozing (`chat` = @kanal yoki -100... ID).
2. Botni har bir kanalga ADMIN qiling (bo'lmasa getChatMember ishlamaydi).
3. Server har safar Telegramdan haqiqiy holatni so'raydi. Xato bo'lsa — obuna hisoblanmaydi.

## 3. Reklama (haqiqiy soniya)
- `ads.json`: reward (tanga), sec (soniya), limit (kuniga), url (reklama havolasi), block (Adsgram blockId, ixtiyoriy).
- Oqim: /api/ad/start (server vaqtni yozadi) → reklama ochiladi → /api/ad/claim.
  Soniya o'tmagan bo'lsa server RAD etadi; bir sessiya = bir mukofot; kunlik limit serverda.
- Adsgram: blockId yozilsa reklama Adsgram orqali ko'rsatiladi. Server tasdig'ini
  yoqish uchun Adsgram kabinetida Reward URL ga
  `https://DOMEN/adsgram/reward?userid=[userId]&secret=MAXFIY` yozing,
  ADSGRAM_SECRET va ADSGRAM_REQUIRE=1 bering.
  (Parametr nomlarini Adsgram hujjatidan tekshiring — men tasdiqlay olmadim.)

## 4. index.html
Faylda `var API_BASE='';` ni topib `var API_BASE='https://DOMEN';` qiling.
Jonli qilishdan oldin: `ADMIN_DEMO=false`, `ADMIN_TG_ID` ni to'ldiring.
Admin → Vazifalar: REKLAMA SONIYASI va ADSGRAM blockId maydonlari bor.

## Eslatma
Admin tekshiruvi serverda (ADMIN_TG_ID) bajariladi. Balans hozircha serverda faqat reklamadan hisoblanadi.

## 5. Hamma telefonda avtomatik yangilanish (YANGI)
- Admin panelda qo'ygan hamma narsa (kanallar, vazifalar, auksion lotlari, sandiqlar, xizmatlar, skinlar,
  karta, bot nomi, e'lon) va Rasm rejimida qo'ygan rasmlar serverda saqlanadi (`config.json`, `uploads/`).
- Boshqa telefonlar har 15 soniyada tekshiradi va o'zi yangilanadi.
- Faqat ADMIN_TG_ID yoza oladi. Boshqalar faqat o'qiydi.
- Admin birinchi marta serverga ulansa, telefonidagi eski ro'yxat va rasmlar serverga o'zi yuklanadi.
- Kanallar va reklama vazifalari endi admin paneldagi ro'yxatdan olinadi (`channels.json`/`ads.json` faqat boshlang'ich).
  Kanal "@NOM" maydoni to'g'ri @kanal bo'lishi shart (obuna tekshiruvi shu bilan ishlaydi).
- MUHIM: server `config.json`, `uploads/` va `db.json` ni doimiy diskda saqlashi kerak
  (Render/Railway bepul rejimida fayllar o'chib ketishi mumkin; kerak bo'lsa DISK ulang).
- Hali umumiy emas: foydalanuvchi balansi, auksiondagi takliflar, layk, promokodlar, musiqa fayli.
