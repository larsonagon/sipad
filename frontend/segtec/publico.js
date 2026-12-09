// SIPAD · ICAF por enlace (gestión del asesor). Un módulo, dos pantallas:
//   · /segtec/publico.html → solo el enlace (crear, copiar, abrir/cerrar, mensaje).
//   · /segtec/segtec.html  → resumen de las respuestas recibidas, dentro de #icafRespuestas,
//                            con acceso a la página de revisión (/segtec/respuestas.html).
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

// ---------------- Utilidades UI ----------------
const $ = (s, e = document) => e.querySelector(s)
function el(tag, attrs = {}, ...hijos) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v
    else if (k === 'text') e.textContent = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (k === 'value') e.value = v ?? ''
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
function debounce(fn, ms = 700) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms) } }
const enlacePublico = (token) => `${location.origin}/icaf/?t=${token}`

let ENLACE = null
let CONTEOS = { pendiente: 0, incorporado: 0, descartado: 0 }

const PANEL = document.getElementById('icafRespuestas')
const SOLO_ENLACE = !PANEL
const vista = () => PANEL || $('#vista')

// ---------------- Carga ----------------
async function cargar() {
  const a = await api('/api/icaf-publico/enlace')
  ENLACE = a.enlace; CONTEOS = a.conteos
  pintar()
}
const intentar = (fn) => async () => { try { await fn() } catch (e) { toast(e.message, 'error') } }

// ---------------- Enlace ----------------
function tarjetaEnlace() {
  const caja = el('section', { class: 'vr-card' }, el('h3', { text: 'Enlace del formulario' }))
  if (!ENLACE) {
    caja.append(
      el('p', { class: 'vr-muted', text: 'Todavía no hay enlace. Al crearlo queda abierto y listo para enviar.' }),
      el('div', { class: 'vr-acciones' }, el('button', { class: 'btn-primary', type: 'button', text: 'Crear enlace',
        onclick: intentar(async () => { ENLACE = (await api('/api/icaf-publico/enlace', { method: 'POST', body: {} })).enlace; pintar(); toast('Enlace creado', 'success') }) })))
    return caja
  }
  const abierta = ENLACE.estado === 'abierta'
  const url = enlacePublico(ENLACE.token)
  caja.append(
    el('p', { class: 'vr-muted' }, el('span', { class: `vr-estado ${abierta ? 'abierta' : 'cerrada'}`, text: abierta ? 'Abierto' : 'Cerrado' }),
      abierta ? ' Recibe respuestas. Es un solo enlace para toda la entidad: cada funcionario elige su dependencia.' : ' No recibe respuestas. Quien lo abra verá que el formulario se cerró.'),
    el('div', { class: `vr-enlace ${abierta ? '' : 'inactivo'}` },
      el('code', { text: url }),
      el('button', { class: 'btn-secondary btn-md', type: 'button', text: 'Copiar',
        onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Enlace copiado', 'success') } catch { toast('No se pudo copiar; selecciónelo y cópielo a mano', 'warning') } } }),
      el('a', { class: 'btn-secondary btn-md', href: url, target: '_blank', rel: 'noopener', text: 'Abrir' })))

  const msg = el('textarea', { class: 'ip-mensaje', maxlength: '2000', placeholder: 'Ej.: Por favor diligéncielo antes del viernes. Si tiene dudas, comuníquese con Gestión Documental.' })
  msg.value = ENLACE.mensaje || ''
  const guardarMsg = debounce(async () => {
    try { ENLACE = (await api('/api/icaf-publico/enlace', { method: 'PUT', body: { mensaje: msg.value } })).enlace; toast('Mensaje guardado', 'success') }
    catch (e) { toast(e.message, 'error') }
  })
  msg.addEventListener('input', guardarMsg)
  caja.append(el('label', { class: 'vr-muted', style: 'display:block;margin-top:14px;' }, 'Mensaje que verá el funcionario al abrir el formulario (opcional)', msg))

  const nuevo = el('button', { class: 'btn-secondary btn-md', type: 'button', text: 'Generar enlace nuevo' })
  nuevo.addEventListener('click', intentar(async () => {
    if (nuevo.dataset.confirmar !== '1') { nuevo.dataset.confirmar = '1'; nuevo.textContent = 'Confirmar: el enlace anterior dejará de funcionar'; setTimeout(() => { nuevo.dataset.confirmar = ''; nuevo.textContent = 'Generar enlace nuevo' }, 6000); return }
    ENLACE = (await api('/api/icaf-publico/enlace/token', { method: 'POST' })).enlace; pintar(); toast('Enlace nuevo generado', 'success')
  }))
  caja.append(el('div', { class: 'vr-acciones' },
    el('button', { class: abierta ? 'btn-secondary btn-md' : 'btn-primary btn-md', type: 'button', text: abierta ? 'Cerrar formulario' : 'Abrir formulario',
      onclick: intentar(async () => { ENLACE = (await api('/api/icaf-publico/enlace', { method: 'PUT', body: { estado: abierta ? 'cerrada' : 'abierta' } })).enlace; pintar() }) }),
    nuevo))
  return caja
}

function pintar() {
  const v = vista()
  if (SOLO_ENLACE) {
    const n = CONTEOS.pendiente || 0
    v.replaceChildren(tarjetaEnlace(), el('p', { class: n ? 'ip-aviso' : 'vr-muted' },
      n === 0 ? 'No hay respuestas por revisar. ' : n === 1 ? 'Hay 1 respuesta por revisar. ' : `Hay ${n} respuestas por revisar. `,
      el('a', { href: '/segtec/respuestas.html', text: 'Ver las respuestas y la medición' }), '.'))
    return
  }
  // Pantalla del ICAF: solo el resumen. La revisión se hace en su propia página.
  const total = (CONTEOS.pendiente || 0) + (CONTEOS.incorporado || 0) + (CONTEOS.descartado || 0)
  const n = CONTEOS.pendiente || 0
  v.replaceChildren(
    el('h2', { text: 'Respuestas del formulario por enlace' }),
    el('p', { class: 'vr-muted', text: !ENLACE ? 'Todavía no ha creado el enlace del formulario. Créelo con el botón «ICAF por enlace».'
      : !total ? 'Todavía no ha llegado ninguna respuesta por el enlace.'
      : 'Revise las respuestas en su propia página, organizadas por dependencia y con filtros.' }),
    el('div', { class: 'ir-resumen-panel' },
      el('span', { class: `vr-chip ${n ? 'pendiente' : ''}`, text: `Por revisar: ${n}` }),
      el('span', { class: 'vr-chip incluir', text: `Incorporadas: ${CONTEOS.incorporado || 0}` }),
      el('span', { class: 'vr-chip', text: `Descartadas: ${CONTEOS.descartado || 0}` })),
    el('div', { class: 'vr-acciones' },
      el('a', { class: 'btn-primary btn-md', href: '/segtec/respuestas.html', text: n ? `Revisar respuestas (${n})` : 'Ver respuestas' }),
      el('a', { class: 'btn-secondary btn-md', href: '/segtec/respuestas.html#medicion', text: 'Ver medición' })))
}

if (SOLO_ENLACE) {
  renderHeader('ICAF', sessionStorage.getItem('gestion_entidad_nombre') || null)
  cargar().catch(e => { vista().replaceChildren(el('div', { class: 'vr-card vr-vacio', text: e.message })) })
} else {
  // En la pantalla del ICAF el encabezado ya lo pinta segtec.js. Si el usuario no
  // tiene nivel para la bandeja (403), el panel simplemente no se muestra.
  cargar().catch(() => { PANEL.classList.add('hidden') })
}
