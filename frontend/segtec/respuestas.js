// SIPAD · Respuestas del ICAF por enlace (página de revisión del asesor).
// Todo lo que enviaron los funcionarios por el formulario público, agrupado por
// dependencia y plegado: se filtra por estado, dependencia y texto, y se incorpora
// o descarta una respuesta, varias seleccionadas o una dependencia completa.
// La segunda vista (#medicion) es la tabla de posiciones y el tablero por dependencia.
import { renderHeader } from '../components/header.js'

// ---------------- Sesión / API ----------------
function usuarioToken() {
  const t = sessionStorage.getItem('token'); if (!t) return null
  try { return JSON.parse(atob(t.split('.')[1])) } catch { return null }
}
const USER = usuarioToken()
const ES_MASTER = USER?.es_master_admin === true || USER?.es_master_admin === 1

function cabeceras(extra = {}) {
  const h = { Authorization: `Bearer ${sessionStorage.getItem('token')}`, ...extra }
  if (ES_MASTER) {
    const eid = sessionStorage.getItem('gestion_entidad_id') || sessionStorage.getItem('entidad_id')
    if (eid) h['X-Entidad-Id'] = eid
  }
  return h
}
async function api(url, options = {}) {
  const headers = cabeceras(options.headers)
  if (options.body && typeof options.body !== 'string') { headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(options.body) }
  const resp = await fetch(url, { ...options, headers })
  if (resp.status === 401) { sessionStorage.clear(); window.location.href = '/'; throw new Error('Sesión vencida') }
  let j = {}
  try { j = await resp.json() } catch { /* sin cuerpo */ }
  if (!resp.ok || j.ok === false) throw new Error(j.error || `Error ${resp.status}`)
  return j
}

// ---------------- Utilidades ----------------
const $ = (s, e = document) => e.querySelector(s)
function el(tag, attrs = {}, ...hijos) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v || ''
    else if (k === 'text') e.textContent = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (k === 'value') e.value = v ?? ''
    else if (k === 'checked') e.checked = !!v
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v)
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) e.append(h instanceof Node ? h : document.createTextNode(String(h)))
  return e
}
function toast(mensaje, tipo = 'info') {
  let c = document.getElementById('sipad-notifications')
  if (!c) { c = document.createElement('div'); c.id = 'sipad-notifications'; document.body.appendChild(c) }
  const t = document.createElement('div'); t.className = `sipad-toast ${tipo}`; t.textContent = mensaje
  c.appendChild(t)
  requestAnimationFrame(() => requestAnimationFrame(() => t.classList.add('visible')))
  setTimeout(() => { t.classList.remove('visible'); setTimeout(() => t.remove(), 300) }, 4000)
}
const intentar = (fn) => async (...a) => { try { await fn(...a) } catch (e) { toast(e.message, 'error') } }
const fechaCorta = (iso) => iso ? new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'
const fechaLarga = (iso) => iso ? new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
const plano = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const persona = (v) => plano(v).replace(/\s+/g, ' ').trim()
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`
function descargar(nombre, filas) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const blob = new Blob(['﻿' + filas.map(f => f.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = el('a', { href: URL.createObjectURL(blob), download: nombre })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const FRECUENCIA = { diaria: 'Diaria', semanal: 'Semanal', mensual: 'Mensual', trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual', eventual: 'Eventual' }
const FORMATO = { fisico: 'Físico', digital: 'Digital', ambos: 'Físico y digital' }
const ESTADOS = [['pendiente', 'Por revisar'], ['incorporado', 'Incorporadas'], ['descartado', 'Descartadas'], ['todos', 'Todas']]
const ESTADO_TXT = { pendiente: 'Por revisar', incorporado: 'Incorporada', descartado: 'Descartada' }
const SIN_DEP = 'Dependencia eliminada'
const dep = (e) => e.dependencia || SIN_DEP

// ---------------- Estado de la página ----------------
let ENVIOS = []                                   // todos los envíos, de los tres estados
const F = { estado: 'pendiente', dep: '', q: '' } // filtros
const ABIERTOS = new Set()                        // envíos desplegados
const GRUPOS = new Set()                          // dependencias desplegadas
const SELECCION = new Set()                       // envíos marcados (solo pendientes)
let OCUPADO = false                               // hay un lote en curso
let MED = null, ENLACE = null

async function cargarEnvios() {
  const partes = await Promise.all(['pendiente', 'incorporado', 'descartado'].map(e => api(`/api/icaf-publico/envios?estado=${e}`)))
  ENVIOS = partes.flatMap(p => p.envios)
  // Cuántas veces envió cada persona (para avisar de envíos repetidos)
  const veces = new Map()
  ENVIOS.forEach(e => { if (e.estado !== 'descartado') veces.set(persona(e.nombre), (veces.get(persona(e.nombre)) || 0) + 1) })
  ENVIOS.forEach(e => { e._veces = e.estado === 'descartado' ? 1 : (veces.get(persona(e.nombre)) || 1) })
  for (const id of [...SELECCION]) if (!ENVIOS.some(e => e.id === id && e.estado === 'pendiente')) SELECCION.delete(id)
}

// ---------------- Filtros ----------------
function coincide(e) {
  if (F.estado !== 'todos' && e.estado !== F.estado) return false
  if (F.dep && dep(e) !== F.dep) return false
  if (F.q) {
    const texto = plano([e.nombre, e.cargo, e.dependencia, e.observaciones, ...e.actividades.flatMap(a => [a.nombre, a.documentos, a.recibe, a.descripcion])].join(' '))
    if (!texto.includes(plano(F.q))) return false
  }
  return true
}

// ---------------- Acciones ----------------
function avance(texto) { const a = $('#irAvance'); if (a) a.textContent = texto }

async function incorporar(ids) {
  if (OCUPADO || !ids.length) return
  OCUPADO = true
  let ok = 0, tareas = 0, fallas = 0
  try {
    for (const [i, id] of ids.entries()) {
      if (ids.length > 1) avance(`Incorporando ${i + 1} de ${ids.length}…`)
      try { const r = await api(`/api/icaf-publico/envios/${encodeURIComponent(id)}/incorporar`, { method: 'POST' }); ok++; tareas += r.creadas || 0 }
      catch { fallas++ }
    }
  } finally { OCUPADO = false }
  ids.forEach(id => SELECCION.delete(id))
  await cargarEnvios(); pintar()
  toast(`${plural(ok, 'respuesta incorporada', 'respuestas incorporadas')}: ${plural(tareas, 'actividad creada', 'actividades creadas')} en el ICAF${fallas ? `. ${plural(fallas, 'no se pudo', 'no se pudieron')} incorporar` : ''}`, fallas ? 'warning' : 'success')
}

async function descartar(ids) {
  if (OCUPADO || !ids.length) return
  OCUPADO = true
  let ok = 0, fallas = 0
  try {
    for (const [i, id] of ids.entries()) {
      if (ids.length > 1) avance(`Descartando ${i + 1} de ${ids.length}…`)
      try { await api(`/api/icaf-publico/envios/${encodeURIComponent(id)}/descartar`, { method: 'POST' }); ok++ } catch { fallas++ }
    }
  } finally { OCUPADO = false }
  ids.forEach(id => SELECCION.delete(id))
  await cargarEnvios(); pintar()
  toast(`${plural(ok, 'respuesta descartada', 'respuestas descartadas')}${fallas ? `. ${plural(fallas, 'no se pudo', 'no se pudieron')} descartar` : ''}`, fallas ? 'warning' : 'info')
}

// Botón que pide confirmación con un segundo clic (no usa ventanas del navegador)
function botonConfirmar(clase, texto, confirmacion, accion) {
  const b = el('button', { class: clase, type: 'button', text: texto })
  let t = null
  b.addEventListener('click', intentar(async (ev) => {
    ev.stopPropagation()
    if (b.dataset.ok !== '1') {
      b.dataset.ok = '1'; b.textContent = confirmacion
      t = setTimeout(() => { b.dataset.ok = ''; b.textContent = texto }, 5000)
      return
    }
    clearTimeout(t); b.disabled = true
    await accion()
  }))
  return b
}
const alTeclado = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.currentTarget.click() } }

// ---------------- Vista: respuestas ----------------
function fila(dt, dd) { return dd ? [el('dt', { text: dt }), el('dd', { text: dd })] : [] }

function tarea(a, i, abierta) {
  const resumen = [FRECUENCIA[a.frecuencia] || a.frecuencia, a.produce ? (FORMATO[a.formato] || a.formato) : 'No genera documentos'].filter(Boolean).join(' · ')
  return el('details', { class: 'ir-tarea', open: abierta },
    el('summary', {}, `${i + 1}. ${a.nombre}`, el('small', { text: resumen })),
    el('dl', {},
      fila('Documentos que produce', a.documentos),
      fila('Documentos requeridos', a.recibe),
      fila('En qué consiste', a.descripcion),
      !a.documentos && !a.recibe && !a.descripcion ? fila('Detalle', 'El funcionario no escribió más información.') : []))
}

function filaEnvio(e) {
  const abierto = ABIERTOS.has(e.id)
  const caja = el('div', { class: `ir-envio ${abierto ? 'ir-abierto' : ''}` })
  const marca = e.estado === 'pendiente'
    ? el('input', { type: 'checkbox', checked: SELECCION.has(e.id), 'aria-label': `Seleccionar la respuesta de ${e.nombre}`,
        onclick: (ev) => ev.stopPropagation(),
        onchange: (ev) => { if (ev.target.checked) SELECCION.add(e.id); else SELECCION.delete(e.id); pintarLote() } })
    : el('span', {})
  caja.append(el('div', { class: 'ir-envio-cab', role: 'button', tabindex: '0', 'aria-expanded': String(abierto), onkeydown: alTeclado,
    onclick: () => { if (abierto) ABIERTOS.delete(e.id); else ABIERTOS.add(e.id); caja.replaceWith(filaEnvio(e)) } },
    marca,
    el('span', { class: 'ir-flecha', text: '▸' }),
    el('span', { class: 'ir-envio-nombre' }, e.nombre, e.cargo ? el('small', { text: e.cargo }) : null),
    el('span', { class: 'ir-insignias' },
      e._veces > 1 ? el('span', { class: 'ir-insignia repetido', title: 'Esta persona envió el formulario más de una vez', text: `${e._veces} envíos` }) : null,
      F.estado === 'todos' ? el('span', { class: `ir-insignia ${e.estado === 'pendiente' ? '' : e.estado}`, text: ESTADO_TXT[e.estado] }) : null),
    el('span', { class: 'ir-meta', text: `${plural(e.actividades.length, 'tarea', 'tareas')} · ${fechaCorta(e.enviado_en)}` })))

  if (abierto) {
    const det = el('div', { class: 'ir-detalle' })
    const pocas = e.actividades.length <= 2
    e.actividades.forEach((a, i) => det.append(tarea(a, i, pocas)))
    if (e.observaciones) det.append(el('p', { class: 'ip-aviso', text: `Comentario del funcionario: ${e.observaciones}` }))
    if (e.estado === 'pendiente') {
      det.append(el('div', { class: 'vr-acciones' },
        el('button', { class: 'btn-primary btn-md', type: 'button', text: `Incorporar al ICAF (${plural(e.actividades.length, 'actividad', 'actividades')})`, onclick: intentar(() => incorporar([e.id])) }),
        el('button', { class: 'btn-secondary btn-md', type: 'button', text: 'Descartar', onclick: intentar(() => descartar([e.id])) })))
    } else {
      det.append(el('p', { class: 'vr-muted', text: `${ESTADO_TXT[e.estado]} el ${fechaLarga(e.revisado_en)}${e.revisado_por ? ` por ${e.revisado_por}` : ''}` }))
    }
    caja.append(det)
  }
  return caja
}

function grupo(nombre, lista, forzarAbierto) {
  const abierto = forzarAbierto || GRUPOS.has(nombre)
  const pendientes = lista.filter(e => e.estado === 'pendiente')
  const tareas = lista.reduce((n, e) => n + e.actividades.length, 0)
  const personas = new Set(lista.map(e => persona(e.nombre))).size
  const caja = el('section', { class: `ir-grupo ${abierto ? 'ir-abierto' : ''}` })
  caja.append(el('div', { class: 'ir-grupo-cab', role: 'button', tabindex: '0', 'aria-expanded': String(abierto), onkeydown: alTeclado,
    onclick: () => { if (GRUPOS.has(nombre)) GRUPOS.delete(nombre); else GRUPOS.add(nombre); pintar() } },
    el('span', { class: 'ir-flecha', text: '▸' }),
    el('h3', { text: nombre }),
    el('span', { class: 'ir-meta', text: `${plural(personas, 'funcionario', 'funcionarios')} · ${plural(lista.length, 'respuesta', 'respuestas')} · ${plural(tareas, 'tarea', 'tareas')}` }),
    pendientes.length > 1 ? botonConfirmar('btn-secondary btn-md', `Incorporar las ${pendientes.length}`, `Confirmar: incorporar ${pendientes.length} respuestas`, () => incorporar(pendientes.map(e => e.id))) : null))
  if (abierto) lista.forEach(e => caja.append(filaEnvio(e)))
  return caja
}

function pintarLote() {
  const viejo = $('#irLote'); if (viejo) viejo.remove()
  if (!SELECCION.size) return
  const ids = [...SELECCION]
  $('#vista').append(el('div', { class: 'ir-lote', id: 'irLote' },
    el('span', { id: 'irAvance', text: plural(ids.length, 'respuesta seleccionada', 'respuestas seleccionadas') }),
    el('span', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
      botonConfirmar('', `Incorporar al ICAF (${ids.length})`, 'Confirmar incorporación', () => incorporar(ids)),
      botonConfirmar('sec', 'Descartar', 'Confirmar descarte', () => descartar(ids)),
      el('button', { class: 'sec', type: 'button', text: 'Quitar selección', onclick: () => { SELECCION.clear(); pintar() } }))))
}

function exportar(lista) {
  const filas = [['Dependencia', 'Funcionario', 'Cargo', 'Fecha de envío', 'Estado', 'N.º', 'Tarea', 'Periodicidad', 'Genera documentos', 'Documentos que produce', 'Formato', 'Documentos requeridos', 'En qué consiste', 'Comentario']]
  lista.forEach(e => e.actividades.forEach((a, i) => filas.push([dep(e), e.nombre, e.cargo || '', fechaLarga(e.enviado_en), ESTADO_TXT[e.estado], i + 1, a.nombre,
    FRECUENCIA[a.frecuencia] || a.frecuencia, a.produce ? 'Sí' : 'No', a.documentos || '', a.produce ? (FORMATO[a.formato] || a.formato) : '', a.recibe || '', a.descripcion || '', i === 0 ? (e.observaciones || '') : ''])))
  descargar('Respuestas-ICAF.csv', filas)
}

function vistaRespuestas(v) {
  const cuenta = (est) => ENVIOS.filter(e => e.estado === est).length
  const vivos = ENVIOS.filter(e => e.estado !== 'descartado')
  const cifra = (n, texto) => el('div', { class: 'ir-cifra' }, el('b', { text: String(n) }), el('span', { text: texto }))
  v.append(el('div', { class: 'ir-cifras' },
    cifra(cuenta('pendiente'), 'por revisar'),
    cifra(cuenta('incorporado'), 'incorporadas'),
    cifra(new Set(vivos.map(e => persona(e.nombre))).size, 'funcionarios respondieron'),
    cifra(vivos.reduce((n, e) => n + e.actividades.length, 0), 'tareas registradas'),
    cifra(new Set(vivos.map(dep)).size, 'dependencias con respuesta')))

  // Filtros: el selector de dependencia cuenta lo que hay en el estado elegido
  const base = ENVIOS.filter(e => F.estado === 'todos' || e.estado === F.estado)
  const porDep = new Map()
  base.forEach(e => porDep.set(dep(e), (porDep.get(dep(e)) || 0) + 1))
  if (F.dep && !porDep.has(F.dep)) F.dep = ''
  const sel = el('select', { id: 'irDep', 'aria-label': 'Dependencia' },
    el('option', { value: '', text: `Todas las dependencias (${base.length})` }),
    [...porDep.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es')).map(([d, n]) => el('option', { value: d, text: `${d} (${n})`, selected: d === F.dep })))
  sel.addEventListener('change', () => { F.dep = sel.value; pintar() })
  const buscar = el('input', { type: 'search', id: 'irBuscar', placeholder: 'Buscar por funcionario, cargo, tarea o documento…', value: F.q, 'aria-label': 'Buscar' })
  let espera = null
  buscar.addEventListener('input', () => {
    clearTimeout(espera)
    espera = setTimeout(() => { F.q = buscar.value.trim(); pintar(); const b = $('#irBuscar'); b.focus(); b.setSelectionRange(b.value.length, b.value.length) }, 300)
  })

  const lista = ENVIOS.filter(coincide).sort((a, b) => dep(a).localeCompare(dep(b), 'es') || a.nombre.localeCompare(b.nombre, 'es') || String(a.enviado_en).localeCompare(String(b.enviado_en)))
  const grupos = new Map()
  lista.forEach(e => { if (!grupos.has(dep(e))) grupos.set(dep(e), []); grupos.get(dep(e)).push(e) })

  v.append(el('section', { class: 'ir-filtros' },
    el('div', { class: 'ir-fila' },
      el('div', { class: 'vr-seg', role: 'group', 'aria-label': 'Estado' }, ESTADOS.map(([k, txt]) => el('button', { type: 'button', class: F.estado === k ? 'on' : '',
        text: `${txt} (${k === 'todos' ? ENVIOS.length : cuenta(k)})`, onclick: () => { F.estado = k; pintar() } })))),
    el('div', { class: 'ir-fila' }, sel, buscar),
    el('div', { class: 'ir-fila' },
      el('button', { class: 'ir-enlace-btn', type: 'button', text: 'Desplegar todo', onclick: () => { grupos.forEach((l, d) => { GRUPOS.add(d); l.forEach(e => ABIERTOS.add(e.id)) }); pintar() } }),
      el('button', { class: 'ir-enlace-btn', type: 'button', text: 'Contraer todo', onclick: () => { GRUPOS.clear(); ABIERTOS.clear(); pintar() } }),
      lista.some(e => e.estado === 'pendiente') ? el('button', { class: 'ir-enlace-btn', type: 'button', text: 'Seleccionar lo que se ve',
        onclick: () => { lista.forEach(e => { if (e.estado === 'pendiente') SELECCION.add(e.id) }); grupos.forEach((l, d) => GRUPOS.add(d)); pintar() } }) : null,
      lista.length ? el('button', { class: 'ir-enlace-btn', type: 'button', text: 'Descargar lo que se ve (CSV)', onclick: () => exportar(lista) }) : null,
      el('span', { class: 'ir-resultado', text: `${plural(lista.length, 'respuesta', 'respuestas')} en ${plural(grupos.size, 'dependencia', 'dependencias')}` }))))

  if (!lista.length) {
    v.append(el('div', { class: 'vr-card vr-vacio', text: ENVIOS.length ? 'Ninguna respuesta coincide con los filtros.' : 'Todavía no ha llegado ninguna respuesta por el enlace.' }))
    return
  }
  // Con una sola dependencia a la vista, o al buscar, los grupos se muestran abiertos
  const abrirTodos = grupos.size === 1 || !!F.q
  grupos.forEach((l, d) => v.append(grupo(d, l, abrirTodos)))
  pintarLote()
}

// ---------------- Vista: medición ----------------
function celda(tag, texto, clase) { return el(tag, { class: clase || '', text: texto }) }

function vistaMedicion(v) {
  const P = MED.puntaje
  const inicio = el('input', { type: 'date', value: MED.campana_inicio || '', style: 'font:inherit;font-size:14px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:9px;' })
  inicio.addEventListener('change', intentar(async () => {
    await api('/api/icaf-publico/enlace', { method: 'PUT', body: { campana_inicio: inicio.value || null } })
    toast('Fecha de inicio guardada', 'success'); await mostrar()
  }))
  v.append(el('section', { class: 'vr-card' },
    el('h3', { text: 'Cómo se calcula el puntaje (100 puntos)' }),
    el('ul', { class: 'ip-reglas' },
      el('li', {}, el('b', { text: `Detalle, ${P.detalleRecibe + P.detalleExplica}: ` }), `promedio de sus tareas; ${P.detalleRecibe} si indicó qué documentos recibe para empezar y ${P.detalleExplica} si explicó cómo la hace.`),
      el('li', {}, el('b', { text: `Cobertura, ${P.porTarea * P.topeTareas}: ` }), `${P.porTarea} puntos por tarea, con tope de ${P.topeTareas} tareas.`),
      el('li', {}, el('b', { text: `Oportunidad, ${P.oportunidad[0]}: ` }), `según el día del primer envío: ${P.oportunidad.map((n, i) => `día ${i + 1}, ${n}`).join('; ')}; después, 0.`)),
    el('p', { class: 'vr-muted', text: 'El puntaje queda en firme cuando usted incorpora la respuesta al ICAF; mientras está por revisar es provisional, y si la descarta deja de contar. Quien envía varias veces queda con un solo puntaje (sus tareas se suman sin repetir). Los empates se definen por sorteo.' }),
    ENLACE ? el('label', { class: 'vr-muted', style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;' }, 'Primer día de la campaña:', inicio) : null,
    ENLACE && !MED.campana_inicio ? el('p', { class: 'ip-aviso', text: 'Indique el primer día de la campaña. Mientras no lo haga, nadie recibe puntos por oportunidad.' }) : null))

  if (MED.pendientes) v.append(el('p', { class: 'ip-aviso', text: MED.pendientes === 1
    ? 'Hay 1 respuesta por revisar. Aparece en la tabla con puntaje provisional hasta que la incorpore o la descarte.'
    : `Hay ${MED.pendientes} respuestas por revisar. Aparecen en la tabla con puntaje provisional hasta que las incorpore o las descarte.` }))

  const caja = el('section', { class: 'vr-card' },
    el('div', { class: 'ip-envio-cab' }, el('h3', { text: 'Tabla de posiciones' }),
      MED.ranking.length ? el('button', { class: 'btn-secondary btn-md', type: 'button', text: 'Descargar (CSV)', onclick: () => descargar('Medicion-ICAF.csv',
        [['Puesto', 'Funcionario', 'Cargo', 'Dependencia', 'Tareas', 'Detalle (50)', 'Cobertura (30)', 'Oportunidad (20)', 'Total (100)', 'Empate', 'Puntaje'],
          ...MED.ranking.map(f => [f.posicion, f.nombre, f.cargo || '', f.dependencia || '', f.tareas, f.detalle, f.cobertura, f.oportunidad, f.total, f.empate ? 'Sí' : 'No', f.provisional ? 'Provisional' : 'En firme'])]) }) : null))
  if (!MED.ranking.length) caja.append(el('div', { class: 'vr-vacio', text: 'Todavía no ha respondido ningún funcionario.' }))
  else {
    caja.append(el('table', { class: 'vr-tabla' },
      el('thead', {}, el('tr', {}, celda('th', 'Puesto'), celda('th', 'Funcionario'), celda('th', 'Dependencia', 'ocultable'), celda('th', 'Tareas', 'num'),
        celda('th', 'Detalle', 'num ocultable'), celda('th', 'Cobertura', 'num ocultable'), celda('th', 'Oportunidad', 'num ocultable'), celda('th', 'Total', 'num'))),
      el('tbody', {}, MED.ranking.map(f => el('tr', { class: [f.posicion <= 3 ? 'ip-podio' : '', f.provisional ? 'ip-provisional' : ''].join(' ').trim() },
        celda('td', `${f.posicion}.º`, 'num'),
        el('td', {}, el('b', { text: f.nombre }), f.cargo ? el('div', { class: 'vr-muted', text: f.cargo }) : null,
          f.provisional ? el('div', { class: 'ip-nota-prov', text: 'Puntaje provisional: falta incorporar' }) : null,
          f.empate ? el('div', { class: 'ip-empate', text: 'Empate: se define por sorteo' }) : null),
        celda('td', f.dependencia || '—', 'ocultable'), celda('td', String(f.tareas), 'num'),
        celda('td', String(f.detalle), 'num ocultable'), celda('td', String(f.cobertura), 'num ocultable'), celda('td', String(f.oportunidad), 'num ocultable'),
        el('td', { class: 'num' }, el('b', { text: String(f.total) })))))))
  }
  v.append(caja)

  const sin = MED.dependencias.filter(d => !d.funcionarios).length
  v.append(el('section', { class: 'vr-card' },
    el('h3', { text: 'Respuestas por dependencia' }),
    el('p', { class: 'vr-muted', text: `Cuenta lo recibido (por revisar e incorporado). ${sin === 1 ? '1 dependencia no ha respondido.' : `${sin} dependencias no han respondido.`}` }),
    el('table', { class: 'vr-tabla' },
      el('thead', {}, el('tr', {}, celda('th', 'Dependencia'), celda('th', 'Funcionarios que respondieron', 'num'), celda('th', 'Tareas', 'num'))),
      el('tbody', {}, MED.dependencias.map(d => el('tr', { class: d.funcionarios ? '' : 'ip-cero' },
        celda('td', d.nombre), celda('td', String(d.funcionarios), 'num'), celda('td', String(d.tareas), 'num')))))))
}

// ---------------- Ruteo (#respuestas | #medicion) ----------------
const enMedicion = () => location.hash === '#medicion'

function pintar() {
  const v = $('#vista'); v.replaceChildren()
  $('#modoRespuestas').classList.toggle('on', !enMedicion())
  $('#modoMedicion').classList.toggle('on', enMedicion())
  if (enMedicion()) vistaMedicion(v); else vistaRespuestas(v)
}

async function mostrar() {
  if (enMedicion()) {
    const [a, m] = await Promise.all([api('/api/icaf-publico/enlace'), api('/api/icaf-publico/medicion')])
    ENLACE = a.enlace; MED = m
  } else {
    await cargarEnvios()
  }
  pintar()
}
const alFallar = (e) => { $('#vista').replaceChildren(el('div', { class: 'vr-card vr-vacio', text: e.message })) }

renderHeader('ICAF', sessionStorage.getItem('gestion_entidad_nombre') || null)
window.addEventListener('hashchange', () => { mostrar().catch(alFallar) })
mostrar().catch(alFallar)
