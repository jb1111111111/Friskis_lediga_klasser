# Aktivera autobokning i Cloudflare

Koden för autobokning finns i den här mappen. Den behöver Cloudflare-bindningar innan den kan köras.

## 1. Skapa D1-databasen

Kör från mappen `worker`:

```bash
npx wrangler d1 create friskis-autobookings
```

Kopiera databasens ID från svaret och ersätt `REPLACE_WITH_D1_DATABASE_ID` i `wrangler.toml`.

## 2. Skapa tabellerna

```bash
npx wrangler d1 migrations apply friskis-autobookings --remote
```

## 3. Skapa VAPID-nycklar för pushnotiser

```bash
npx web-push generate-vapid-keys
```

Spara nycklarna säkert. Lägg aldrig privatnyckeln i GitHub.

Konfigurera dem som Cloudflare Worker-secrets:

```bash
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_SUBJECT
```

Använd värdena från nyckelgeneratorn. Som `VAPID_SUBJECT` kan du ange:

`https://jb1111111111.github.io/`

De befintliga BRP- och apphemligheterna (`BRP_USERNAME`, `BRP_PASSWORD`, `APP_PASSWORD` och eventuellt `APP_USERNAME`) ska finnas kvar i Worker-miljön.

## 4. Publicera Workern

Från mappen `worker`:

```bash
npx wrangler deploy
```

Konfigurationen binder D1 som `DB`, schemaläggaren som `AUTOBOOKING` och det gemensamma bokningslåset som `BOOKING_LOCK`. Wrangler skapar Durable Object-migreringarna vid publiceringen.

Cron Trigger kontrollerar var 15:e minut om en reservplats har omvandlats till en vanlig bokning.

## 5. Aktivera push i appen

När Worker och GitHub Pages har publicerats:
1. Logga in i appen.
2. Tryck på **Aktivera pushnotiser**.
3. Tillåt notiser i webbläsaren.

Push behöver aktiveras separat på varje enhet/webbläsare.

## Viktigt

Autobokningen ska inte testas med ett skarpt pass förrän D1, Durable Object-bindningarna och VAPID-nycklarna är konfigurerade och Worker-versionen är publicerad. Kontrollera också att BRP accepterar bokningsanropen från Worker.
