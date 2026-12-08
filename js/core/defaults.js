// Valores por defecto: materiales, herramientas, máquina y construcción.

export const DEFAULT_MATERIALS = [
  { id: 'mel18_blanco', name: 'Melamina 18 Blanco', T: 18, sheetL: 2440, sheetW: 1830, price: 950, grain: false, color: '#f1efe9', bandPrice: 6 },
  { id: 'mel18_gris', name: 'Melamina 18 Gris Cachemira', T: 18, sheetL: 2440, sheetW: 1830, price: 1050, grain: false, color: '#b9b4ad', bandPrice: 6 },
  { id: 'mel18_roble', name: 'Melamina 18 Roble Natural', T: 18, sheetL: 2440, sheetW: 1830, price: 1150, grain: true, color: '#b88a55', bandPrice: 7 },
  { id: 'mel18_crema', name: 'Melamina 18 Crema', T: 18, sheetL: 2440, sheetW: 1830, price: 1050, grain: false, color: '#e9dccd', bandPrice: 6 },
  { id: 'mdf15', name: 'MDF 15 crudo', T: 15, sheetL: 2440, sheetW: 1220, price: 520, grain: false, color: '#c9a77c', bandPrice: 0 },
  { id: 'hdf3', name: 'HDF 3 Blanco (fondos)', T: 3, sheetL: 2440, sheetW: 1830, price: 380, grain: false, color: '#ece9e2', bandPrice: 0 },
  { id: 'mdf6', name: 'MDF 6 (fondos)', T: 6, sheetL: 2440, sheetW: 1220, price: 260, grain: false, color: '#cfb08a', bandPrice: 0 },
];

export const DEFAULT_TOOLS = [
  { id: 'T1', number: 1, name: 'Fresa recta 6 mm', type: 'endmill', dia: 6, rpm: 18000, feed: 2500, plunge: 600, stepdown: 6 },
  { id: 'T2', number: 2, name: 'Broca 5 mm', type: 'drill', dia: 5, rpm: 12000, feed: 1000, plunge: 800, stepdown: 6 },
  { id: 'T3', number: 3, name: 'Broca 7 mm (confirmat)', type: 'drill', dia: 7, rpm: 12000, feed: 1000, plunge: 800, stepdown: 6 },
];

export const DEFAULT_MACHINE = {
  post: 'grbl', // grbl | generic
  toolChange: 'split', // split (un archivo por herramienta) | manual (pausa M0) | atc (M6)
  zZero: 'top', // top (superficie del tablero) | bed (cama de sacrificio)
  safeZ: 10,
  overcut: 0.4, // mm que se corta dentro de la cama de sacrificio
  sheetTrim: 10, // margen perimetral del tablero
  partSpacing: 12, // separación entre piezas (>= diámetro de fresa)
  tabs: true,
  tabHeight: 2.5,
  tabLength: 8,
  climb: false,
  rampEntry: true,
  allowRotate: true,
  bedL: 2500,
  bedW: 1850,
};

export const DEFAULT_CONSTRUCTION = {
  gap: 3, // holgura entre frentes
  grooveOffset: 10, // distancia de la ranura del fondo al canto trasero
  grooveDepth: 8,
  grooveClear: 0.5,
  joinDia: 7, // confirmat: taladro pasante en la pieza que recibe
  cupDia: 35,
  cupDepth: 13,
  cupOffset: 22.5, // centro de cazoleta al canto de la puerta
  plateSetback: 37, // sistema 32
  pinDia: 5,
  pinDepth: 12,
  slideClear: 12.5, // holgura de corredera por lado
  slides: [250, 300, 350, 400, 450, 500, 550],
  kickSetback: 40,
  handleSpacing: 128,
  shelfSetback: 20,
};

export const DEFAULT_PRICES = {
  currency: '$',
  hardware: {
    Bisagra: 45,
    'Corredera (par)': 180,
    'Soporte de repisa': 2,
    Jaladera: 60,
    Confirmat: 1.5,
    'Barra de colgar (m)': 90,
    'Soporte de barra': 15,
    'Pata niveladora': 18,
    'Pistón elevable': 140,
    'Compás de caída': 120,
    'Clip de zócalo': 6,
    'Perfil gola (m)': 220,
  },
  machineRate: 450, // por hora de CNC
  laborRate: 180, // por hora de armado
  margin: 35, // %
  tax: 16, // %
  waste: 10, // % extra de canto
};
