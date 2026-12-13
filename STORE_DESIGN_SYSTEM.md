# DESIGN SYSTEM — ESKALAPP STOREFRONT (TIENDA PÚBLICA)

## 1. Dirección estética
Catálogo editorial mayorista (referentes: Aesop, Stripe Checkout, catálogos B2B modernos).
Prioridad absoluta: escaneabilidad de precios por escala, fotos limpias de producto y confianza en el pago anticipado.

## 2. Tokens CSS obligatorios (prohibido hardcodear colores fuera de :root)
- `--bg: #F7F6F2` (fondo general papel cálido, nunca blanco puro ni gris azulado)
- `--surface: #FFFFFF` (tarjetas y modal de producto)
- `--surface-subtle: #F2F1EC` (caja de escalas, contenedores secundarios)
- `--border: #E5E3DC` (bordes nítidos de 1px; sin sombras difusas)
- `--border-strong: #D0CEC4` (hover e inputs activos)
- `--ink: #161614` (texto principal)
- `--muted: #66655E` (metadatos, SKU, precio tachado/referencia)
- `--accent: <color_tienda>` (ej. `#2E6B46`; único color protagonista)
- `--accent-soft: color-mix(in srgb, var(--accent) 8%, #FFFFFF)`
- `--accent-border: color-mix(in srgb, var(--accent) 24%, #E5E3DC)`
- `--radius-card: 10px` | `--radius-control: 8px` | `--radius-pill: 6px`

## 3. Tipografía
- Títulos de producto, UI, botones y tablas: `'Plus Jakarta Sans', 'Inter', sans-serif`.
- `Fraunces`: reservada EXCLUSIVAMENTE para el wordmark/header o titulares editoriales cortos (máx. 5 palabras). NUNCA en títulos de producto ni en MAYÚSCULAS.
- Todos los precios, montos de ahorro, cantidades y escalas deben llevar `font-variant-numeric: tabular-nums`.

## 4. Reglas de componentes
- **Fotos de producto:** `aspect-ratio: 1 / 1`, fondo `#FFFFFF`, `object-fit: contain`, `padding: 12px`, borde inferior `1px solid var(--border)`. PROHIBIDO fondo blur/difuminado lateral.
- **Barra de progreso de escalas:** fondo `var(--surface-subtle)`, borde `1px solid var(--border)`, riel `4px` en `#DFDDD5`, relleno y nodos activos en `var(--accent)`.
- **Botón CTA:** altura fija `44px`, fondo `var(--accent)`, texto `#FFFFFF`, `border-radius: var(--radius-control)`, peso `600`, sin sombra de color.
- **Iconografía:** únicamente SVG inline monocromático (`15px–16px`, `stroke-width: 1.6`, `currentColor`).

## 5. Lista explícita de PROHIBIDOS (anti-"AI slop")
- Cero colores violetas/lilas/índigo (`#7c3aed`, `#a855f7`, `#f3e8ff`, etc.) en escalas o banners.
- Cero emojis nativos de sistema (`🖼️`, `🔥`, `🚀`, `✅`, `📦`) en botones, links, badges o pestañas.
- Cero degradados en botones, textos o barras de progreso.
- Cero `box-shadow` grandes o coloreados; la separación se resuelve con contraste de superficie y borde `1px solid var(--border)`.
- No repetir marca y categoría en el subtítulo del producto si son iguales (`Elfbar · Elfbar` → mostrar solo `Elfbar`).
