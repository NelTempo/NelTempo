// Instrucciones de armado paso a paso para cada mueble.

export function assemblySteps(entry, project) {
  const { piece, built } = entry;
  const parts = built.parts;
  const names = (kind) => parts.filter((p) => p.kind === kind).map((p) => `${p.id} ${p.name}`);
  const steps = [];
  const list = (arr) => arr.join(', ');

  steps.push({
    title: 'Revisar y enchapar',
    text: `Verifica las ${parts.length} piezas con sus etiquetas. Pega el canto en los bordes marcados en el despiece antes de armar.`,
  });
  if (built.manual.length) {
    steps.push({ title: 'Taladros de canto', text: 'La CNC sólo taladra caras. Con plantilla de taladro, haz a mano:', items: built.manual });
  }
  const shelves = names('shelf');
  steps.push({
    title: 'Armar el casco',
    text: `Coloca el ${names('side')[0] || 'lateral izquierdo'} acostado con la cara interior hacia arriba. Une ${list([...names('bottom'), ...names('top')])} con confirmat por los taladros pasantes.`,
  });
  if (piece.backboard && names('back').length) {
    steps.push({ title: 'Fondo', text: `Desliza el fondo (${names('back')[0]}) en las ranuras del piso, techo y lateral antes de cerrar con el otro lateral.` });
  }
  steps.push({ title: 'Cerrar el casco', text: 'Coloca el segundo lateral y atornilla. Comprueba la escuadra midiendo las diagonales: deben ser iguales.' });
  const dividers = names('divider');
  if (dividers.length || shelves.length) {
    steps.push({ title: 'Divisores y entrepaños fijos', text: `Instala en este orden, de abajo hacia arriba: ${list([...dividers, ...shelves])}.` });
  }
  if (names('kick').length) steps.push({ title: 'Zócalo', text: `Atornilla el zócalo (${names('kick')[0]}) entre los laterales, ${project.construction.kickSetback} mm hacia dentro del frente.` });
  if (!piece.wallUnit && !piece.kickboard && piece.base > 0) steps.push({ title: 'Patas', text: `Atornilla las patas niveladoras de ${piece.base} mm en el piso del mueble.` });
  const hasRail = built.extras.some((e) => e.type === 'rail');
  if (hasRail) steps.push({ title: 'Barra de colgar', text: 'Atornilla los soportes en las marcas y corta la barra a la medida indicada en herrajes.' });
  if (names('shelfAdj').length) steps.push({ title: 'Repisas', text: `Inserta los soportes en los taladros y coloca: ${list(names('shelfAdj'))}.` });
  const boxes = parts.filter((p) => p.kind === 'drawerSide').length / 2;
  if (boxes) {
    steps.push({ title: 'Cajones', text: `Arma ${boxes} caja(s): laterales + frente interior + trasera con confirmat, clava el fondo y verifica escuadra. Monta las correderas en los taladros del casco y en la caja.` });
    steps.push({ title: 'Frentes de cajón', text: 'Fija cada frente con 4 tornillos desde dentro de la caja dejando 3 mm de holgura entre frentes.' });
  }
  if (names('door').length || names('flap').length) {
    steps.push({ title: 'Puertas', text: `Coloca las bisagras en las cazoletas Ø35, engánchalas en las bases del casco y ajusta con los tornillos de regulación. Piezas: ${list([...names('door'), ...names('flap')])}.` });
  }
  if (piece.handle !== 'ninguno') steps.push({ title: 'Jaladeras', text: 'Atornilla las jaladeras en los taladros pasantes (entre centros de 128 mm).' });
  if (piece.wallUnit) steps.push({ title: 'Colgar', text: `Fija el mueble a la pared con taquetes y escuadras o colgadores, a ${piece.posY} mm del piso.` });
  return steps;
}
