# NelTempo Muebles

Diseñador paramétrico de muebles que corre en el navegador y genera los archivos para cortarlos en una CNC.
Se inspira en el flujo de EasyFormStudio: **dibujas el frente plano y lo ves en 3D**.

## Cómo usarlo

```bash
node server.mjs        # o: npm start
# abre http://localhost:8080
```

No necesita instalar dependencias (three.js va incluido en `vendor/`). También puedes subir la carpeta a cualquier hosting estático, por ejemplo GitHub Pages.
El proyecto se guarda solo en el navegador. Con **Guardar** y **Abrir** lo exportas e importas como archivo `.json`.

## Flujo de trabajo

1. **Diseño**: elige una plantilla (ropero, gabinete de cocina, alacena, cajonera, librero, recibidor, mueble de TV o caja vacía) y ajusta ancho, alto y fondo.
2. Con **Divisor** o **Estante**, haz clic dentro de una celda para dividirla. Verás la medida libre antes del clic. Para ajustar, arrastra el tablero o escribe la medida.
3. Con **Elegir**, toca una o varias celdas y asígnales un frente: sin frente, puerta con bisagra a la izquierda o a la derecha, dos puertas, abatible hacia arriba o hacia abajo, o cajones. También puedes poner una barra de colgar o repisas móviles.
4. En **Mueble completo** defines si va colgado o de pie, el zócalo o las patas, el fondo ranurado, los materiales de casco, frentes y fondo, las jaladeras y los soportes de repisa.
5. **Habitación 3D**: coloca los muebles en la pared, abre puertas y cajones, usa la vista explosionada y saca capturas.
6. **Despiece**: lista de corte por material, con cantos, veta y número de tablero. Se exporta a CSV o PDF.
7. **Tableros**: optimización del corte (MaxRects) que respeta la veta, con el aprovechamiento de cada tablero.
8. **CNC**: G-code por tablero y DXF por capas. **Descargar todo (.zip)** junta G-code, DXF, despiece y proyecto.
9. **Presupuesto**: tableros, canto, herrajes, horas de CNC y de armado, utilidad e IVA. Todos los precios se editan en **Ajustes**.
10. **Armado y etiquetas**: instrucciones paso a paso, lista de herrajes y etiquetas imprimibles por pieza.

## Qué mecaniza la CNC

| Operación | Herramienta por defecto |
|---|---|
| Uniones confirmat (Ø7 pasante en la pieza que recibe) | Broca 7 mm |
| Soportes de repisa, bases de bisagra, correderas, jaladeras (Ø5) | Broca 5 mm |
| Cazoletas de bisagra Ø35 × 13 (vaciado en hélice) | Fresa recta 6 mm |
| Ranura del fondo (mínimo el ancho de la fresa) | Fresa recta 6 mm |
| Contorno exterior con rampa de entrada y puentes de sujeción | Fresa recta 6 mm |

- **Origen**: X0 Y0 en la esquina inferior izquierda del tablero. Z0 en la cara superior del tablero o en la cama de sacrificio, según configures.
- **Controlador**: GRBL o genérico. Puedes sacar un archivo por herramienta, un solo archivo con pausa `M0` para cambiar a mano, o usar `M6` si tienes cambio automático.
- Una CNC de 3 ejes solo trabaja la cara de arriba. Por eso los taladros de canto (la rosca del confirmat) aparecen en **Armado** como trabajo manual. Si un taladro queda en la cara de abajo de un divisor, se hace pasante.
- Los laterales izquierdo y derecho salen en espejo correctamente. Cada pieza se coloca en el tablero con la cara mecanizada hacia arriba.

**Antes de cortar, revisa siempre la simulación** en tu programa de control (Candle, UGS, gSender, Mach3…), y confirma diámetros, avances y profundidades para tu máquina y tu material.

## Estructura

```
index.html, css/style.css
js/core/   lógica sin interfaz (se puede probar con Node)
  layout.js     árbol de celdas: divisores y entrepaños
  build.js      genera piezas 3D, uniones, herrajes y frentes
  geometry.js   pasa piezas 3D a 2D (caras, espejo, cantos)
  nesting.js    optimización de tableros
  gcode.js      G-code (taladros, hélices, ranuras, contornos con puentes)
  dxf.js        DXF R12 por capas
  quote.js, assembly.js, templates.js, defaults.js, project.js
js/ui/     editor 2D (SVG), visor 3D (three.js), aplicación
tests/     pruebas: npm test
```
