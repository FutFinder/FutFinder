# Capturas reales de la app para Instagram

Las piezas no dibujan pantallas: usan capturas de la app de verdad. Se sacan
de la **app web contra la base local**, con un elenco de cuentas demo
(`@demo.futfinder.test`) y datos de ejemplo. Nunca contra producción.

## Pasos

1. **Stack local de Supabase levantado** (`supabase_db_futfinder-local`,
   API en `127.0.0.1:54321`).
2. **Datos demo:** `node marketing/instagram/capturas/cargar-demo.mjs`.
   Crea las 24 cuentas demo y corre `datos-demo.sql` (partidos, clubes, chat).
   Se puede repetir: rehace lo demo con horas relativas a ahora.
3. **La app web contra la base local, en una copia del repo** (para no
   apartar el `.env` de la carpeta donde se trabaja; ver la memoria sobre
   `web:local`):
   ```bash
   D=/tmp/futfinder-capturas; rm -rf $D; mkdir -p $D
   git archive HEAD | tar -x -C $D
   ln -s "$PWD/node_modules" $D/node_modules
   cd $D && EXPO_NO_DOTENV=1 EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
     EXPO_PUBLIC_SUPABASE_ANON_KEY=<la anon de demostración de scripts/web-local.mjs> \
     EXPO_PUBLIC_SENTRY_DSN= CI=1 npx expo start --web --clear --port 8090
   ```
   Antes de capturar, confirma que el bundle **no** tiene la URL de
   producción (`grep -c jvfoendzblkoxvwvommz` tiene que dar 0).
4. **Capturar:** `node marketing/instagram/capturas/capturar.mjs [toma…]`.
   Las tomas están en `tomas.mjs`; cada una exige un texto en pantalla para
   no guardar una captura en blanco. Salen a 1170×2532 en
   `marketing/instagram/salida/capturas/` (no se versiona).

Después: `node marketing/instagram/render.mjs <carpeta de piezas>`.

## Reglas

- Ningún texto de la app se inventa: si una pieza muestra un botón, un aviso o
  una pantalla, sale de una captura. Los textos sueltos de las piezas usan
  las palabras de la app (por ejemplo «TrueScore», no «Trust»).
- En las piezas se usa solo el trozo importante de cada captura (`.recorte`):
  sin barra superior ni menú inferior.
- Los datos de ejemplo no son de personas reales.
- La base local la comparten otras sesiones: los clubes demo van en La Reina
  y Peñalolén porque en Ñuñoa y Providencia hay clubes de prueba que se
  colarían como rivales.
- Si la app cambia antes de publicar, se vuelve a capturar y a generar.
