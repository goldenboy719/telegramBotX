import { Bot, InlineKeyboard, InputFile } from "grammy";
import axios from "axios";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

// ====== SOZLAMALAR ======
// Render uchun sozlamalar: BotFather tokeni va Telegram admin ID raqamini shu yerga yozing.
// Tokenni GitHub kabi ochiq repozitoriyga joylamang.
const TOKEN = "9131981605:AAG4ucE_vzkKO1eqOxSo3LQXcecsc58G-Bo";
const ADMIN_ID = 7341809933;
// ========================

const API = "https://gutendex.com";
const DATA_DIR =
    process.env.DATA_DIR || (fs.existsSync("/data") ? "/data" : ".");
const DB_FILE = path.join(DATA_DIR, "users.json");
const CACHE_FILE = path.join(DATA_DIR, "cache.json");
const PER_PAGE = 8;
const UZ_PER_PAGE = 8;
const CACHE_TTL = 6 * 3600 * 1000; // 6 soat (ms)

if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const CATEGORIES = {
    ertak: ["🧚 Bolalar ertaklari", "fairy tales"],
    bola: ["🧒 Bolalar kitoblari", "children"],
    roman: ["📖 Romanlar / sarguzasht", "adventure"],
    kulgu: ["😄 Komediya / hazil", "humor"],
    qorq: ["👻 Qo'rqinchli (ghost/horror)", "horror"],
    detektiv: ["🕵️ Detektiv", "detective"],
    fantast: ["🚀 Fantastika", "science fiction"],
    tarix: ["🏛 Tarix", "history"],
    fan: ["🔬 Fan va texnika", "science"],
    sheir: ["🪶 She'riyat", "poetry"],
    hayot: ["👤 Tarjimai hol", "biography"],
    falsafa: ["🧠 Falsafa", "philosophy"],
    sevgi: ["💞 Sevgi haqida romanlar", "love stories"],
    badiiy: ["📚 Badiiy adabiyot (klassika)", "fiction"],
    hikoya: ["📝 Hikoyalar", "short stories"],
    drama: ["🎭 Drama / pyesalar", "drama"],
    tarixroman: ["⚔️ Tarixiy romanlar", "historical fiction"],
    qollanma: ["🛠 Qo'llanma / instruksiya", "handbooks"],
    oshpaz: ["🍳 Pazandalik", "cooking"],
    matem: ["🔢 Matematika", "mathematics"],
    bog: ["🌱 Bog'dorchilik / qishloq xo'jaligi", "gardening"],
};

const BAD_WORDS = [
    "erotic",
    "sex",
    "porn",
    "adult",
    "prostitut",
    "obscen",
    "brothel",
];

// Lotin, o'zbek va kirill yozuvlari uchun Unicode so'z chegaralari
const ADULT_QUERY =
    /(?:18\s*\+|(?<![\p{L}\p{N}_])(?:porn[\p{L}]*|sex[\p{L}]*|seks[\p{L}]*|xxx|erotic[\p{L}]*|erotik[\p{L}]*|nude[\p{L}]*|hentai|секс[\p{L}]*|порн[\p{L}]*|эротик[\p{L}]*|голы[\p{L}]*)(?![\p{L}\p{N}_]))/iu;

const MAX_WARNINGS = 3;
const PROFANITY =
    /(?<![\p{L}\p{N}_])(?:fuck[\p{L}]*|shit[\p{L}]*|bitch[\p{L}]*|asshole[\p{L}]*|bastard[\p{L}]*|jalab[\p{L}]*|qanjiq[\p{L}]*|ko'?tak[\p{L}]*|sikay[\p{L}]*|onangni[\p{L}]*|бля[\p{L}]*|сука|суки|сучк[\p{L}]*|хуй[\p{L}]*|хуе[\p{L}]*|хуя[\p{L}]*|пизд[\p{L}]*|еба[\p{L}]*|ебл[\p{L}]*|мудак[\p{L}]*|залуп[\p{L}]*|пидор[\p{L}]*|пидар[\p{L}]*)(?![\p{L}\p{N}_])/iu;

const waitingFeedback = new Set();
const uzSearchCache = new Map(); // uid -> filtered book ids

// ---------- Bazani boshqarish ----------
function loadDb() {
    if (fs.existsSync(DB_FILE)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf-8"));
            const db = {
                approved: Array.isArray(parsed.approved) ? parsed.approved : [],
                pending: parsed.pending && typeof parsed.pending === "object" ? parsed.pending : {},
                blocked: Array.isArray(parsed.blocked) ? parsed.blocked : [],
                uz_books: Array.isArray(parsed.uz_books) ? parsed.uz_books : [],
                warnings: parsed.warnings && typeof parsed.warnings === "object" ? parsed.warnings : {},
            };
            // Eski yozuvlarga barqaror ID berish
            let migrated = false;
            for (const b of db.uz_books) {
                if (!b.id) {
                    b.id = crypto.randomBytes(4).toString("hex");
                    migrated = true;
                }
            }
            if (migrated) saveDb(db);
            return db;
        } catch (e) {
            console.error("DB o'qishda xato:", e);
        }
    }
    return { approved: [], pending: {}, blocked: [], uz_books: [], warnings: {} };
}

function saveDb(db) {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf-8");
}

function isAllowed(uid) {
    if (ADMIN_ID && uid === ADMIN_ID) return true;
    const db = loadDb();
    return db.approved.includes(uid);
}

// ---------- Kesh ----------
let cache = {};
if (fs.existsSync(CACHE_FILE)) {
    try {
        cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
    } catch {
        cache = {};
    }
}
if (!cache._titles) cache._titles = {};
if (!cache._bad) cache._bad = {};

function saveCache() {
    try {
        const keys = Object.keys(cache).filter((k) => k !== "_titles" && k !== "_bad");
        if (keys.length > 400) {
            keys.sort((a, b) => cache[a].t - cache[b].t);
            for (let i = 0; i < 100; i++) delete cache[keys[i]];
        }
        fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), "utf-8");
    } catch (e) {
        console.error("[kesh] saqlanmadi:", e);
    }
}

function isBad(book) {
    const text = (book.subjects || [])
        .concat(book.bookshelves || [])
        .join(" ")
        .toLowerCase();
    return BAD_WORDS.some((w) => text.includes(w));
}

function slim(data) {
    const results = [];
    for (const b of data.results || []) {
        const idStr = b.id.toString();
        const bad = isBad(b);
        cache._titles[idStr] = b.title || "";
        cache._bad[idStr] = bad;
        results.push({
            id: b.id,
            title: b.title || "",
            authors: (b.authors || []).slice(0, 1).map((a) => ({ name: a.name || "" })),
            subjects: b.subjects || [],
            bookshelves: b.bookshelves || [],
        });
    }
    return { next: data.next, results };
}

async function fetchApi(pathStr, params = {}) {
    const key = pathStr + "?" + JSON.stringify(params);
    const hit = cache[key];
    if (hit && Date.now() - hit.t < CACHE_TTL) {
        return JSON.parse(JSON.stringify(hit.d));
    }

    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const response = await axios.get(API + pathStr, { params, timeout: 25000 });
            let data = response.data;
            if (pathStr === "/books") {
                data = slim(data);
                cache[key] = { t: Date.now(), d: data };
                saveCache();
            }
            return data;
        } catch (e) {
            lastError = e;
            console.error(`[API xato] ${attempt + 1}-urinish:`, e.message);
            await new Promise((r) => setTimeout(r, 1000));
        }
    }
    if (hit) {
        console.log("[kesh] eski nusxa ishlatildi");
        return JSON.parse(JSON.stringify(hit.d));
    }
    throw lastError;
}

// ---------- Klaviaturalar ----------
function booksKeyboard(items, prefix, page, hasNext) {
    const kb = new InlineKeyboard();
    for (const b of items) {
        const author =
            b.authors && b.authors[0] ? b.authors[0].name.split(",")[0] : "?";
        kb.text(`${b.title.slice(0, 45)} — ${author}`, `bk:${b.id}`).row();
    }

    if (prefix && page > 1) {
        kb.text("⬅️ Orqaga", `cat:${prefix}:${page - 1}`);
    }
    if (prefix && hasNext) {
        kb.text("Keyingi ➡️", `cat:${prefix}:${page + 1}`);
    }
    if (prefix && (page > 1 || hasNext)) {
        kb.row();
    }

    kb.text("🏠 Menyu", "menu");
    return kb;
}

function menuKeyboard() {
    const kb = new InlineKeyboard();
    kb.text("🇺🇿 O'zbekcha kitoblar", "uz:p:1").row();
    kb.text("📘 Maktab darsliklari (1–11-sinf)", "dars").row();
    kb.text("💬 Fikr va takliflar", "fikr").row();
    for (const [key, [name]] of Object.entries(CATEGORIES)) {
        kb.text(name, `cat:${key}:1`).row();
    }
    return kb;
}

function uzListKeyboard(books, page, mode = "p") {
    const kb = new InlineKeyboard();
    const start = (page - 1) * UZ_PER_PAGE;
    const chunk = books.slice(start, start + UZ_PER_PAGE);

    for (const b of chunk) {
        kb.text(b.title.slice(0, 55), `uz:g:${b.id}`).row();
    }

    if (page > 1) {
        kb.text("⬅️ Orqaga", `uz:${mode}:${page - 1}`);
    }
    if (start + UZ_PER_PAGE < books.length) {
        kb.text("Keyingi ➡️", `uz:${mode}:${page + 1}`);
    }
    if (page > 1 || start + UZ_PER_PAGE < books.length) {
        kb.row();
    }

    kb.text("🏠 Menyu", "menu");
    return kb;
}

async function safeSendMessage(bot, chatId, text, extra) {
    if (!chatId) return;
    try {
        await bot.api.sendMessage(chatId, text, extra);
    } catch (e) {
        console.error(`[sendMessage xato] ${chatId}:`, e.message);
    }
}

function createBot(token) {
    const bot = new Bot(token);

    bot.catch((err) => {
        console.error("[bot xato]:", err.error || err);
    });

    // ---------- Handlerlar ----------
    bot.command("start", async (ctx) => {
        const uid = ctx.from.id;
        const db = loadDb();
        if (db.blocked.includes(uid)) return;

        if (isAllowed(uid)) {
            return ctx.reply(
                "📚 Xush kelibsiz! Bo'limni tanlang yoki kitob nomini yozing (masalan: Alice, Sherlock, Pinocchio).",
                { reply_markup: menuKeyboard() }
            );
        }

        db.pending[uid.toString()] =
            ctx.from.first_name +
            (ctx.from.last_name ? " " + ctx.from.last_name : "");
        saveDb(db);
        await ctx.reply("⏳ So'rovingiz adminga yuborildi. Tasdiqlashini kuting.");

        const kb = new InlineKeyboard()
            .text("✅ Ruxsat", `ok:${uid}`)
            .text("❌ Rad", `no:${uid}`);

        const uname = ctx.from.username
            ? `@${ctx.from.username}`
            : "username yo'q";
        await safeSendMessage(
            bot,
            ADMIN_ID,
            `🔔 Yangi so'rov:\n${ctx.from.first_name} (${uname})\nID: ${uid}`,
            { reply_markup: kb }
        );
    });

    bot.callbackQuery(/^(ok|no):(\d+)$/, async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) {
            return ctx.answerCallbackQuery({
                text: "Faqat admin",
                show_alert: true,
            });
        }
        const [action, uidStr] = ctx.match[0].split(":");
        const uid = parseInt(uidStr, 10);
        const db = loadDb();
        delete db.pending[uidStr];

        const baseText = ctx.callbackQuery.message?.text || `ID: ${uid}`;

        if (action === "ok") {
            if (!db.approved.includes(uid)) db.approved.push(uid);
            saveDb(db);
            await ctx.editMessageText(baseText + "\n\n✅ Ruxsat berildi");
            await safeSendMessage(
                bot,
                uid,
                "✅ Ruxsat berildi! /start bosing."
            );
        } else {
            saveDb(db);
            await ctx.editMessageText(baseText + "\n\n❌ Rad etildi");
            await safeSendMessage(
                bot,
                uid,
                "❌ Afsuski, so'rovingiz rad etildi."
            );
        }
        await ctx.answerCallbackQuery();
    });

    bot.command("users", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const db = loadDb();
        let text =
            "✅ Ruxsat berilganlar:\n" +
            (db.approved.join("\n") || "yo'q");
        text +=
            "\n\n🚫 Bloklanganlar:\n" +
            (db.blocked.join("\n") || "yo'q");
        const footer = "\n\n/block ID  yoki  /unblock ID";
        await ctx.reply(text.slice(0, 4096 - footer.length) + footer);
    });

    bot.command("block", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const parts = ctx.message.text.trim().split(/\s+/);
        const uid = parseInt(parts[1], 10);
        if (!uid) return ctx.reply("Ishlatish: /block 123456");

        const db = loadDb();
        db.approved = db.approved.filter((id) => id !== uid);
        if (!db.blocked.includes(uid)) db.blocked.push(uid);
        saveDb(db);
        await ctx.reply(`🚫 ${uid} bloklandi`);
    });

    bot.command("unblock", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const parts = ctx.message.text.trim().split(/\s+/);
        const uid = parseInt(parts[1], 10);
        if (!uid) return ctx.reply("Ishlatish: /unblock 123456");

        const db = loadDb();
        db.blocked = db.blocked.filter((id) => id !== uid);
        if (!db.approved.includes(uid)) db.approved.push(uid);
        if (db.warnings) delete db.warnings[uid.toString()];
        saveDb(db);
        await ctx.reply(
            `✅ ${uid} qayta ruxsat oldi (ogohlantirishlar tozalandi)`
        );
    });

    bot.callbackQuery("menu", async (ctx) => {
        if (!isAllowed(ctx.from.id)) return ctx.answerCallbackQuery();
        await ctx.reply("📚 Bo'limni tanlang:", {
            reply_markup: menuKeyboard(),
        });
        await ctx.answerCallbackQuery();
    });

    bot.callbackQuery("dars", async (ctx) => {
        if (!isAllowed(ctx.from.id)) {
            return ctx.answerCallbackQuery({
                text: "Ruxsat yo'q",
                show_alert: true,
            });
        }
        const kb = new InlineKeyboard();
        for (let n = 1; n <= 11; n++) {
            kb.url(`${n}-sinf`, `https://oliygoh.uz/darsliklar?sinf=${n}`);
            if (n % 3 === 0) kb.row();
        }
        kb.row().text("🏠 Menyu", "menu");
        await ctx.reply(
            "📘 Sinfingizni tanlang. Darsliklar o'zbek va rus tilida, PDF ko'rinishida:",
            { reply_markup: kb }
        );
        await ctx.answerCallbackQuery();
    });

    bot.callbackQuery(/^cat:([^:]+):(\d+)$/, async (ctx) => {
        if (!isAllowed(ctx.from.id)) {
            return ctx.answerCallbackQuery({
                text: "Ruxsat yo'q",
                show_alert: true,
            });
        }
        const [, key, pageStr] = ctx.match;
        const category = CATEGORIES[key];
        if (!category) {
            return ctx.answerCallbackQuery({
                text: "Bo'lim topilmadi",
                show_alert: true,
            });
        }

        const page = Math.max(1, parseInt(pageStr, 10) || 1);
        const [name, topic] = category;

        await ctx.answerCallbackQuery({ text: "Yuklanmoqda..." });
        try {
            // Filtrdan keyin bo'sh sahifa yoki kitoblarni tashlab ketish bo'lmasligi uchun
            // API sahifalaridan kerakli miqdordagi mos kitob yig'iladi.
            const needed = page * PER_PAGE + 1;
            const collected = [];
            let apiPage = 1;
            let hasMore = true;
            while (collected.length < needed && hasMore && apiPage <= 30) {
                const data = await fetchApi("/books", {
                    topic,
                    languages: "en",
                    page: apiPage,
                });
                collected.push(...(data.results || []).filter((b) => !isBad(b)));
                hasMore = Boolean(data.next);
                apiPage += 1;
            }
            const start = (page - 1) * PER_PAGE;
            const slice = collected.slice(start, start + PER_PAGE);
            const hasNext = collected.length > start + PER_PAGE;

            if (!slice.length) {
                return ctx.reply("Bu bo'limda boshqa kitob topilmadi.", {
                    reply_markup: new InlineKeyboard().text("🏠 Menyu", "menu"),
                });
            }

            await ctx.reply(`${name} (sahifa ${page}):`, {
                reply_markup: booksKeyboard(slice, key, page, hasNext),
            });
        } catch {
            await ctx.reply(
                "⚠️ Kitoblar bazasi hozir band (sekin javob beryapti). 1-2 daqiqadan keyin qayta urinib ko'ring."
            );
        }
    });

    bot.callbackQuery(/^bk:(\d+)$/, async (ctx) => {
        if (!isAllowed(ctx.from.id)) {
            return ctx.answerCallbackQuery({
                text: "Ruxsat yo'q",
                show_alert: true,
            });
        }
        const bookId = ctx.match[1];
        await ctx.answerCallbackQuery({ text: "Kitob yuborilmoqda..." });

        let title = cache._titles[bookId] || `Kitob ${bookId}`;
        try {
            if (cache._bad[bookId] === true) {
                return ctx.reply("Bu kitob mos kelmaydi.");
            }

            let meta = null;
            if (typeof cache._bad[bookId] !== "boolean") {
                try {
                    meta = await fetchApi(`/books/${bookId}`);
                    const bad = isBad(meta);
                    cache._bad[bookId] = bad;
                    if (meta.title) {
                        title = meta.title;
                        cache._titles[bookId] = meta.title;
                    }
                    saveCache();
                    if (bad) return ctx.reply("Bu kitob mos kelmaydi.");
                } catch {
                    // Metadata olinmasa pastdagi yuklash davom etadi
                }
            }

            let contentBuffer = null;
            let ext = "epub";

            const urls = [
                `https://www.gutenberg.org/cache/epub/${bookId}/pg${bookId}-images.epub`,
                `https://www.gutenberg.org/ebooks/${bookId}.epub.noimages`,
            ];

            for (const url of urls) {
                try {
                    const res = await axios.get(url, {
                        responseType: "arraybuffer",
                        timeout: 90000,
                        maxContentLength: 20 * 1024 * 1024,
                        maxBodyLength: 20 * 1024 * 1024,
                    });
                    if (res.status === 200 && res.data.byteLength > 2000) {
                        contentBuffer = res.data;
                        break;
                    }
                } catch {
                    // Keyingi URL sinab ko'riladi
                }
            }

            if (!contentBuffer) {
                if (!meta) {
                    meta = await fetchApi(`/books/${bookId}`);
                }
                if (isBad(meta)) return ctx.reply("Bu kitob mos kelmaydi.");
                title = meta.title || title;
                const fmts = meta.formats || {};
                let downloadUrl = fmts["application/epub+zip"];
                ext = "epub";
                if (!downloadUrl) {
                    for (const [k, v] of Object.entries(fmts)) {
                        if (k.startsWith("text/plain")) {
                            downloadUrl = v;
                            ext = "txt";
                            break;
                        }
                    }
                }
                if (!downloadUrl) {
                    return ctx.reply("Bu kitobning fayli topilmadi.");
                }
                const res = await axios.get(downloadUrl, {
                    responseType: "arraybuffer",
                    timeout: 120000,
                    maxContentLength: 20 * 1024 * 1024,
                    maxBodyLength: 20 * 1024 * 1024,
                });
                contentBuffer = res.data;
            }

            const safeTitle =
                title.replace(/[^\w\- ]/g, "").slice(0, 60).trim() || "kitob";
            await ctx.replyWithDocument(
                new InputFile(Buffer.from(contentBuffer), `${safeTitle}.${ext}`),
                { caption: `📘 ${title}\nYaxshi o'qish!` }
            );
        } catch (e) {
            console.error(`[kitob xato] ${bookId}:`, e.message);
            await ctx.reply(
                "⚠️ Kitobni yuborib bo'lmadi, 1-2 daqiqadan keyin qayta urinib ko'ring."
            );
        }
    });

    bot.callbackQuery(/^uz:(p|s|g):([a-zA-Z0-9_-]+)$/, async (ctx) => {
        if (!isAllowed(ctx.from.id)) {
            return ctx.answerCallbackQuery({
                text: "Ruxsat yo'q",
                show_alert: true,
            });
        }
        const db = loadDb();
        const books = db.uz_books || [];
        const [, kind, value] = ctx.match;
        await ctx.answerCallbackQuery();

        if (kind === "p") {
            const page = Math.max(1, parseInt(value, 10) || 1);
            if (!books.length) {
                return ctx.reply(
                    "🇺🇿 Hozircha o'zbekcha kitoblar yo'q. Tez orada qo'shiladi!"
                );
            }
            await ctx.reply(`🇺🇿 O'zbekcha kitoblar (${books.length} ta):`, {
                reply_markup: uzListKeyboard(books, page, "p"),
            });
        } else if (kind === "s") {
            const page = Math.max(1, parseInt(value, 10) || 1);
            const ids = uzSearchCache.get(ctx.from.id) || [];
            const found = books.filter((b) => ids.includes(b.id));
            if (!found.length) {
                return ctx.reply("Qidiruv natijasi eskirgan. Qaytadan qidiring.");
            }
            await ctx.reply(`🇺🇿 Topilgan kitoblar (${found.length} ta):`, {
                reply_markup: uzListKeyboard(found, page, "s"),
            });
        } else {
            const book = books.find((b) => b.id === value);
            if (!book) return ctx.reply("Bu kitob topilmadi.");
            try {
                await ctx.replyWithDocument(book.file_id, {
                    caption: `📘 ${book.title}`,
                });
            } catch (e) {
                console.error("[uz kitob xato]:", e.message);
                await ctx.reply(
                    "⚠️ Kitobni yuborib bo'lmadi, keyinroq urinib ko'ring."
                );
            }
        }
    });

    bot.callbackQuery("fikr", async (ctx) => {
        if (!isAllowed(ctx.from.id)) {
            return ctx.answerCallbackQuery({
                text: "Ruxsat yo'q",
                show_alert: true,
            });
        }
        waitingFeedback.add(ctx.from.id);
        await ctx.reply(
            "💬 Fikringizni yoki qanday kitob/bo'lim qo'shish kerakligini yozing, adminga yuboraman.\nBekor qilish: /bekor"
        );
        await ctx.answerCallbackQuery();
    });

    bot.command("fikr", async (ctx) => {
        if (!isAllowed(ctx.from.id)) return;
        waitingFeedback.add(ctx.from.id);
        await ctx.reply(
            "💬 Fikringizni yoki qanday kitob/bo'lim qo'shish kerakligini yozing, adminga yuboraman.\nBekor qilish: /bekor"
        );
    });

    bot.command("bekor", async (ctx) => {
        waitingFeedback.delete(ctx.from.id);
        await ctx.reply("Bekor qilindi.");
    });

    bot.command("uzlist", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const db = loadDb();
        const books = db.uz_books || [];
        if (!books.length) {
            return ctx.reply(
                "O'zbekcha kitoblar yo'q. PDF/EPUB faylni shu yerga yuboring (izohiga kitob nomini yozing)."
            );
        }
        const text = books.map((b, i) => `${i + 1}. ${b.title}`).join("\n");
        const footer = "\n\nO'chirish: /uzdel RAQAM";
        await ctx.reply(text.slice(0, 4096 - footer.length) + footer);
    });

    bot.command("uzdel", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const parts = ctx.message.text.trim().split(/\s+/);
        const n = parseInt(parts[1], 10) - 1;
        const db = loadDb();
        if (isNaN(n) || !db.uz_books || !db.uz_books[n]) {
            return ctx.reply("Ishlatish: /uzdel 3 (/uzlist dagi raqam)");
        }
        const removed = db.uz_books.splice(n, 1)[0];
        saveDb(db);
        await ctx.reply(`🗑 O'chirildi: ${removed.title}`);
    });

    bot.command("id", (ctx) =>
        ctx.reply(`Sizning ID raqamingiz: ${ctx.from.id}`)
    );

    bot.command("test", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const lines = [];
        const checks = [
            [
                "Gutendex (kitoblar bazasi)",
                "https://gutendex.com/books?topic=children&languages=en",
            ],
            ["Gutenberg sayti", "https://www.gutenberg.org/"],
            ["Telegram", "https://api.telegram.org"],
        ];

        for (const [name, url] of checks) {
            try {
                const res = await axios.get(url, { timeout: 20000 });
                lines.push(`✅ ${name}: HTTP ${res.status}`);
            } catch (e) {
                lines.push(`❌ ${name}: ${e.message}`);
            }
        }
        await ctx.reply(lines.join("\n"));
    });

    async function checkProfanity(ctx) {
        const uid = ctx.from.id;
        const text = ctx.message.text || "";
        if (uid === ADMIN_ID || !PROFANITY.test(text)) return false;

        const db = loadDb();
        db.warnings = db.warnings || {};
        const n = (db.warnings[uid.toString()] || 0) + 1;
        db.warnings[uid.toString()] = n;

        if (n > MAX_WARNINGS) {
            db.approved = db.approved.filter((id) => id !== uid);
            if (!db.blocked.includes(uid)) db.blocked.push(uid);
            saveDb(db);
            await ctx.reply(
                "🚫 Ko'p marta so'kindingiz, shuning uchun bloklandingiz."
            );
            const uname = ctx.from.username
                ? `@${ctx.from.username}`
                : "username yo'q";
            await safeSendMessage(
                bot,
                ADMIN_ID,
                `🚫 Avtomatik bloklandi (so'kinish):\n${ctx.from.first_name} (${uname})\nID: ${uid}\n\nXato bo'lsa: /unblock ${uid}`
            );
        } else {
            saveDb(db);
            await ctx.reply(
                `⚠️ Iltimos, so'kinmang! Ogohlantirish ${n}/${MAX_WARNINGS}. Yana so'kinsangiz, bloklanasiz.`
            );
        }
        return true;
    }

    bot.on("message:document", async (ctx) => {
        if (ctx.from.id !== ADMIN_ID) return;
        const doc = ctx.message.document;
        const fileName = (doc.file_name || "").toLowerCase();
        const mime = (doc.mime_type || "").toLowerCase();
        const allowed = fileName.endsWith(".pdf") || fileName.endsWith(".epub") ||
            mime === "application/pdf" || mime === "application/epub+zip";
        if (!allowed) {
            return ctx.reply("Faqat PDF yoki EPUB fayl yuboring.");
        }
        if (doc.file_size && doc.file_size > 20 * 1024 * 1024) {
            return ctx.reply("Fayl hajmi 20 MB dan oshmasligi kerak.");
        }
        const title = (ctx.message.caption || doc.file_name || "Kitob")
            .trim()
            .slice(0, 80);
        const db = loadDb();
        db.uz_books = db.uz_books || [];
        db.uz_books.push({
            id: crypto.randomBytes(4).toString("hex"),
            title,
            file_id: doc.file_id,
        });
        saveDb(db);
        await ctx.reply(
            `✅ Qo'shildi: ${title}\nJami: ${db.uz_books.length} ta. Ro'yxat: /uzlist`
        );
    });

    bot.on("message:text", async (ctx) => {
        const text = ctx.message.text;
        if (text.startsWith("/")) return;

        if (!isAllowed(ctx.from.id)) {
            return ctx.reply("Avval /start bosing va ruxsat kuting.");
        }

        if (await checkProfanity(ctx)) return;

        // Admin Reply orqali javob berish
        if (
            ctx.from.id === ADMIN_ID &&
            ctx.message.reply_to_message &&
            ctx.message.reply_to_message.text
        ) {
            const original = ctx.message.reply_to_message.text;
            const match = original.match(/ID: (\d+)/);
            if (original.includes("Yangi fikr") && match) {
                try {
                    await bot.api.sendMessage(
                        parseInt(match[1], 10),
                        `💬 Admin javobi:\n\n${text}`
                    );
                    return ctx.reply("✅ Javob yuborildi");
                } catch {
                    return ctx.reply(
                        "⚠️ Yuborib bo'lmadi (foydalanuvchi botni to'xtatgan bo'lishi mumkin)."
                    );
                }
            }
        }

        if (waitingFeedback.has(ctx.from.id)) {
            waitingFeedback.delete(ctx.from.id);
            const uname = ctx.from.username
                ? `@${ctx.from.username}`
                : "username yo'q";
            await safeSendMessage(
                bot,
                ADMIN_ID,
                `💬 Yangi fikr/taklif:\n${ctx.from.first_name} (${uname})\nID: ${ctx.from.id}\n\n${text.slice(0, 1000)}\n\n(Javob berish uchun shu xabarga Reply qiling)`
            );
            return ctx.reply("✅ Rahmat! Fikringiz adminga yuborildi.");
        }

        if (ctx.from.id !== ADMIN_ID && ADULT_QUERY.test(text)) {
            const db = loadDb();
            db.approved = db.approved.filter((id) => id !== ctx.from.id);
            if (!db.blocked.includes(ctx.from.id)) db.blocked.push(ctx.from.id);
            saveDb(db);
            await ctx.reply(
                "🚫 Bu bot faqat bolalar va o'quvchilar uchun. Siz bloklandingiz."
            );
            const uname = ctx.from.username
                ? `@${ctx.from.username}`
                : "username yo'q";
            await safeSendMessage(
                bot,
                ADMIN_ID,
                `🚫 Avtomatik bloklandi (18+ so'rov):\n${ctx.from.first_name} (${uname})\nID: ${ctx.from.id}\nSo'rov: ${text.slice(0, 100)}\n\nXato bo'lsa: /unblock ${ctx.from.id}`
            );
            return;
        }

        const q = text.trim().toLowerCase();
        if (!q) return ctx.reply("Kitob nomini yozing.");
        const db = loadDb();
        const uzFound = (db.uz_books || []).filter((b) =>
            b.title.toLowerCase().includes(q)
        );

        if (uzFound.length) {
            uzSearchCache.set(
                ctx.from.id,
                uzFound.map((b) => b.id)
            );
            return ctx.reply("🇺🇿 O'zbekcha kitoblar:", {
                reply_markup: uzListKeyboard(uzFound, 1, "s"),
            });
        }

        try {
            const data = await fetchApi("/books", {
                search: text,
                languages: "en",
            });
            const good = (data.results || []).filter((b) => !isBad(b));
            if (!good.length) {
                return ctx.reply(
                    "Hech narsa topilmadi. Ingliz tilida nom yozib ko'ring."
                );
            }
            await ctx.reply("🔎 Topilganlar:", {
                reply_markup: booksKeyboard(
                    good.slice(0, PER_PAGE * 2),
                    null,
                    1,
                    false
                ),
            });
        } catch {
            await ctx.reply("⚠️ Kitoblar bazasiga ulanib bo'lmadi.");
        }
    });

    return bot;
}

async function prefetch() {
    await new Promise((r) => setTimeout(r, 5000));
    for (const [, [, topic]] of Object.entries(CATEGORIES)) {
        try {
            await fetchApi("/books", { topic, languages: "en", page: 1 });
        } catch {
            // Prefetch xatosi serverni to'xtatmasligi kerak
        }
        await new Promise((r) => setTimeout(r, 2000));
    }
    console.log("[kesh] oldindan yuklash tugadi");
}

let activeBot = null;
let botRunning = false;

export function isBotRunning() {
    return botRunning;
}

export function startBot() {
    if (!TOKEN || TOKEN === "YANGI_TOKENNI_SHU_YERGA_YOZING") {
        console.error("[bot] bot.js ichidagi TOKEN qiymatiga BotFather tokenini yozing.");
        return null;
        return null;
    }

    if (!Number.isSafeInteger(ADMIN_ID) || ADMIN_ID <= 0 || ADMIN_ID === 123456789) {
        console.error("[bot] bot.js ichidagi ADMIN_ID qiymatini o'zingizning Telegram ID raqamingizga almashtiring.");
        return null;
    }

    if (activeBot) return activeBot;

    activeBot = createBot(TOKEN);
    prefetch();
    activeBot
        .start({
            onStart: (info) => {
                botRunning = true;
                console.log(`[bot] Ishga tushdi: @${info.username}`);
            },
        })
        .catch((err) => {
            console.error("[bot] Ishga tushishda xato:", err.message);
            botRunning = false;
            activeBot = null;
        });

    return activeBot;
}

export async function stopBot() {
    if (!activeBot) return;
    const b = activeBot;
    activeBot = null;
    botRunning = false;
    await b.stop();
}

// `node bot.js` orqali alohida ishga tushirilganda
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
    const bot = startBot();
    if (!bot) process.exit(1);

    const shutdown = async () => {
        await stopBot();
        process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
