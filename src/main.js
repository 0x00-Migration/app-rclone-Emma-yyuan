import { locale, t, translate } from './i18n.js'

translate()

// ---- Helpers ---------------------------------------------------------------------

const $ = (id) => document.getElementById(id)

async function api(method, path, body) {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status}`), { status: res.status })
  return data
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children.flat()) if (child != null) node.append(child)
  return node
}

function svg(path, size = 16) {
  const wrap = document.createElement('span')
  wrap.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`
  return wrap.firstChild
}
const ICON = {
  drive: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15h.01M11 15h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
}

const sizeFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
function bytes(n) {
  if (!n || n < 0) return n === 0 ? '0 B' : '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${sizeFormat.format(n)} ${units[i]}`
}
const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
const when = (iso) => (iso ? dateFormat.format(new Date(iso)) : '—')
function seconds(s) {
  if (s == null || !isFinite(s)) return '—'
  s = Math.round(s)
  if (s < 60) return `${s} s`
  return `${Math.floor(s / 60)} min ${s % 60} s`
}

let toastTimer
function toast(text, bad = false) {
  const box = $('toast')
  box.textContent = text
  box.className = bad ? 'toast bad' : 'toast'
  box.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { box.hidden = true }, bad ? 5000 : 2500)
}

function confirmBox(text) {
  return new Promise((resolve) => {
    const dialog = $('confirmDialog')
    $('confirmText').textContent = text
    const done = (answer) => { dialog.close(); resolve(answer) }
    $('confirmOk').onclick = () => done(true)
    $('confirmCancel').onclick = () => done(false)
    dialog.oncancel = () => resolve(false)
    dialog.showModal()
  })
}

function promptBox() {
  return new Promise((resolve) => {
    const dialog = $('promptDialog')
    const input = $('promptInput')
    input.value = ''
    $('promptForm').onsubmit = (e) => { e.preventDefault(); dialog.close(); resolve(input.value.trim()) }
    $('promptCancel').onclick = () => { dialog.close(); resolve('') }
    dialog.oncancel = () => resolve('')
    dialog.showModal()
    input.focus()
  })
}

// ---- State (kept across reloads) ----------------------------------------------------

const saved = JSON.parse(localStorage.getItem('rclone-ui') || '{}')
const state = {
  tab: saved.tab || 'browse',
  remote: saved.remote || null,
  path: saved.path || '',
  remotes: [],
  job: saved.job || null,
}
function save() {
  localStorage.setItem('rclone-ui', JSON.stringify({ tab: state.tab, remote: state.remote, path: state.path, job: state.job }))
}

// ---- Tabs -------------------------------------------------------------------------

function showTab(tab) {
  state.tab = tab
  save()
  for (const button of document.querySelectorAll('[data-tab]')) {
    const on = button.dataset.tab === tab
    button.setAttribute('aria-selected', String(on))
    button.tabIndex = on ? 0 : -1
    $(`panel-${button.dataset.tab}`).hidden = !on
  }
  if (tab === 'history') renderHistory()
  if (tab === 'sync') { fillSyncSelects(); renderSchedules().catch(() => {}) }
}
for (const button of document.querySelectorAll('[data-tab]')) button.addEventListener('click', () => showTab(button.dataset.tab))

// ---- Remotes ----------------------------------------------------------------------

async function loadState() {
  const data = await api('GET', 'state')
  state.remotes = data.remotes
  $('versionText').textContent = t('version', { version: data.version })
  if (!state.remotes.some((r) => r.name === state.remote)) {
    state.remote = state.remotes[0]?.name || null
    state.path = ''
  }
  renderRemotes()
  fillSyncSelects()
}

function renderRemotes() {
  const list = $('remoteList')
  list.replaceChildren()
  if (!state.remotes.length) {
    list.append(el('li', { class: 'empty-side', text: t('noRemotes') }))
    return
  }
  for (const remote of state.remotes) {
    const current = remote.name === state.remote
    list.append(el('li', { class: 'remote-row' },
      el('button', {
        type: 'button', class: 'remote', 'aria-current': current ? 'true' : 'false',
        'aria-label': `${remote.name} (${remote.folder || 'Files'})`,
        onclick: () => { state.remote = remote.name; state.path = ''; save(); renderRemotes(); showTab('browse'); loadFiles() },
      },
        el('span', { class: 'remote-icon' }, svg(ICON.drive)),
        el('span', { class: 'remote-text' },
          el('div', { class: 'remote-name', text: remote.name }),
          el('div', { class: 'remote-folder', text: `Files/${remote.folder}`.replace(/\/$/, '') }),
        ),
      ),
      el('button', {
        type: 'button', class: 'icon-button', 'aria-label': `${t('deleteRemote')}: ${remote.name}`,
        onclick: () => deleteRemote(remote.name),
      }, svg(ICON.trash)),
    ))
  }
}

async function deleteRemote(name) {
  if (!(await confirmBox(t('deleteRemoteConfirm', { name })))) return
  try {
    await api('DELETE', 'remotes', { name })
    await loadState()
    loadFiles()
  } catch (error) { toast(error.message, true) }
}

$('newRemoteButton').addEventListener('click', () => {
  $('remoteName').value = ''
  $('remoteFolder').value = ''
  $('remoteError').textContent = ''
  $('remoteDialog').showModal()
  $('remoteName').focus()
})
$('remoteCancel').addEventListener('click', () => $('remoteDialog').close())
$('remoteForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  try {
    const { remote } = await api('POST', 'remotes', { name: $('remoteName').value.trim(), folder: $('remoteFolder').value.trim() })
    $('remoteDialog').close()
    state.remote = remote.name
    state.path = ''
    await loadState()
    showTab('browse')
    loadFiles()
  } catch (error) {
    $('remoteError').textContent = error.message
  }
})

// ---- Browse -----------------------------------------------------------------------

function renderBreadcrumb() {
  const crumbs = $('breadcrumb')
  crumbs.replaceChildren()
  if (!state.remote) return
  const parts = state.path ? state.path.split('/') : []
  const go = (path) => () => { state.path = path; save(); loadFiles() }
  crumbs.append(el('li', {}, el('button', { type: 'button', onclick: go('') , text: state.remote })))
  parts.forEach((part, i) => crumbs.append(el('li', {}, el('button', { type: 'button', onclick: go(parts.slice(0, i + 1).join('/')), text: part }))))
}

async function loadFiles() {
  const area = $('fileArea')
  renderBreadcrumb()
  showSize()
  $('newFolderButton').disabled = !state.remote
  $('refreshButton').disabled = !state.remote
  if (!state.remote) {
    area.replaceChildren(el('div', { class: 'empty' }, svg(ICON.drive, 40), el('div', { text: t('pickRemote') })))
    return
  }
  let items
  try {
    items = (await api('POST', 'list', { remote: state.remote, path: state.path })).items
  } catch (error) {
    if (state.path) { state.path = ''; save(); return loadFiles() }
    area.replaceChildren(el('div', { class: 'empty', text: error.message }))
    return
  }
  if (!items.length) {
    area.replaceChildren(el('div', { class: 'empty' }, svg(ICON.folder, 40), el('div', { text: t('emptyFolder') })))
    return
  }
  const rows = items.map((item) => el('tr', {},
    el('td', {}, el('div', { class: 'file-name' },
      el('span', { class: `ficon ${item.isDir ? 'dir' : 'file'}` }, svg(item.isDir ? ICON.folder : ICON.file)),
      item.isDir
        ? el('button', { type: 'button', onclick: () => { state.path = item.path; save(); loadFiles() }, text: item.name })
        : el('span', { text: item.name }),
    )),
    el('td', { class: 'num', text: item.isDir ? '—' : bytes(item.size) }),
    el('td', { class: 'date', text: when(item.modTime) }),
  ))
  area.replaceChildren(el('table', { class: 'files', 'aria-label': t('browse') },
    el('thead', {}, el('tr', {}, el('th', { text: t('name') }), el('th', { class: 'num', text: t('size') }), el('th', { text: t('modified') }))),
    el('tbody', {}, rows),
  ))
}

$('refreshButton').addEventListener('click', () => loadFiles())
$('newFolderButton').addEventListener('click', async () => {
  const name = await promptBox()
  if (!name) return
  try {
    await api('POST', 'mkdir', { remote: state.remote, path: state.path ? `${state.path}/${name}` : name })
    loadFiles()
  } catch (error) { toast(error.message, true) }
})

// ---- Sync -------------------------------------------------------------------------

let fromChosen = false
$('fromRemote').addEventListener('change', () => { fromChosen = true })

function fillSyncSelects() {
  for (const id of ['fromRemote', 'toRemote']) {
    const select = $(id)
    const before = select.value
    select.replaceChildren(...state.remotes.map((r) => el('option', { value: r.name, text: r.name })))
    if (state.remotes.some((r) => r.name === before)) select.value = before
  }
  // Start from the remote that is open, and send to another one.
  if (!fromChosen && state.remotes.some((r) => r.name === state.remote)) $('fromRemote').value = state.remote
  if ($('fromRemote').value === $('toRemote').value) {
    const other = state.remotes.find((r) => r.name !== $('fromRemote').value)
    if (other) $('toRemote').value = other.name
  }
  $('startButton').disabled = state.remotes.length === 0 || !!(state.job && state.job.status === 'running')
}

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener('change', () => { $('syncWarning').hidden = radio.value !== 'sync' || !radio.checked })
}

$('syncForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  const mode = document.querySelector('input[name="mode"]:checked').value
  try {
    const { job } = await api('POST', 'sync', {
      mode,
      from: { remote: $('fromRemote').value, path: $('fromPath').value.trim() },
      to: { remote: $('toRemote').value, path: $('toPath').value.trim() },
    })
    state.job = job
    save()
    watchJob()
  } catch (error) { toast(error.message, true) }
})

let jobTimer = null
function route(job) {
  const side = (end) => (end.path ? `${end.remote} / ${end.path}` : end.remote)
  return `${side(job.from)}  →  ${side(job.to)}`
}

function renderJob(job, progress) {
  const card = $('jobCard')
  card.hidden = false
  const total = progress?.totalBytes || 0
  const pct = job.status === 'done' ? 100 : total ? Math.min(100, Math.round((progress.bytes / total) * 100)) : 0
  const stat = (label, value) => el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: label }), el('div', { class: 'stat-value', text: value }))
  const children = [
    el('div', { class: 'job-head' },
      el('div', { class: 'job-route', text: `${job.mode === 'copy' ? t('modeCopy').split(/[：–]/)[0].trim() : t('sync')}  ${route(job)}` }),
      el('span', { class: `badge ${job.status}`, text: t(job.status) }),
    ),
    el('div', { class: 'bar', role: 'progressbar', 'aria-label': t('progress'), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) },
      el('span', { style: `width:${pct}%` })),
    el('div', { class: 'job-stats' },
      stat(t('progress'), `${pct}%  ·  ${bytes(progress ? progress.bytes : job.bytes)}${total ? ` / ${bytes(total)}` : ''}`),
      stat(t('files'), progress ? t('filesDone', { done: progress.transfers, total: progress.totalTransfers }) : String(job.files)),
      stat(t('speed'), progress && progress.speed > 0 ? `${bytes(progress.speed)}/s` : '—'),
      stat(job.status === 'running' ? t('eta') : t('errors'), job.status === 'running' ? seconds(progress?.eta) : String(job.errors || 0)),
    ),
  ]
  if (progress?.transferring?.length) {
    children.push(el('div', { class: 'now', text: `${t('transferring')}: ${progress.transferring.map((f) => `${f.name} ${f.percentage}%`).join(', ')}` }))
  }
  const error = job.error || progress?.lastError
  if (error) children.push(el('div', { class: 'entry-error', text: error }))
  if (job.status === 'running') {
    children.push(el('div', { class: 'form-foot' }, el('button', { type: 'button', class: 'button ghost', text: t('stop'), onclick: () => api('POST', 'stop', { id: job.id }).catch((e) => toast(e.message, true)) })))
  }
  card.replaceChildren(...children)
}

async function watchJob() {
  clearTimeout(jobTimer)
  if (!state.job) return
  try {
    const { job, progress } = await api('POST', 'job', { id: state.job.id })
    state.job = job
    save()
    renderJob(job, progress)
    fillSyncSelects()
    if (job.status === 'running') jobTimer = setTimeout(watchJob, 500)
    else {
      toast(job.status === 'done' ? `${t('done')} · ${t('copied', { size: bytes(job.bytes) })}` : `${t(job.status)}: ${job.error}`, job.status !== 'done')
      if (state.tab === 'history') renderHistory()
      if (state.remote === job.to.remote) loadFiles()
    }
  } catch (error) {
    if (error.status === 404) { state.job = null; save(); $('jobCard').hidden = true; fillSyncSelects() }
    else jobTimer = setTimeout(watchJob, 1500)
  }
}

// ---- History ----------------------------------------------------------------------

async function renderHistory() {
  const list = $('historyList')
  const { history } = await api('GET', 'history')
  if (!history.length) {
    list.replaceChildren(el('div', { class: 'card empty', text: t('noHistory') }))
    return
  }
  list.replaceChildren(...history.map((job) => {
    const failedFiles = (job.transfers || []).filter((f) => f.error)
    return el('article', { class: 'card entry', 'aria-label': `${route(job)} ${t(job.status)}` },
      el('div', { class: 'entry-head' },
        el('span', { class: `badge ${job.status}`, text: t(job.status) }),
        job.trigger === 'schedule' ? el('span', { class: 'badge schedule', text: t('scheduled') }) : null,
        el('span', { class: 'entry-route', text: route(job) }),
      ),
      el('div', { class: 'entry-meta' },
        el('span', { text: `${t('started')}: ${when(job.startedAt)}` }),
        el('span', { text: `${t('transferred')}: ${bytes(job.bytes)}` }),
        el('span', { text: `${t('files')}: ${job.files}` }),
        el('span', { text: `${t('errors')}: ${job.errors || 0}` }),
        job.duration != null ? el('span', { text: `${t('duration')}: ${seconds(job.duration)}` }) : null,
      ),
      job.error ? el('div', { class: 'entry-error', text: job.error }) : null,
      job.transfers?.length
        ? el('details', {},
            el('summary', { text: `${t('details')} (${job.transfers.length})` }),
            el('ul', {}, job.transfers.map((f) => el('li', { class: f.error ? 'bad' : '', text: `${f.name} · ${bytes(f.size)}${f.checked ? ` · ${t('checkedOnly')}` : ''}${f.error ? ` · ${f.error}` : ''}` }))))
        : null,
      failedFiles.length ? null : null,
    )
  }))
}

$('clearHistoryButton').addEventListener('click', async () => {
  await api('DELETE', 'history').catch((e) => toast(e.message, true))
  renderHistory()
})

// ---- New feature: folder size --------------------------------------------------------

async function showSize() {
  const box = $('sizeText')
  box.textContent = ''
  if (!state.remote) return
  const remote = state.remote
  try {
    const { count, bytes: total } = await api('POST', 'size', { remote })
    if (remote === state.remote) box.textContent = t('sizeSummary', { count, size: bytes(total) })
  } catch {}
}

// ---- New feature: search -------------------------------------------------------------

let searching = ''
$('searchForm').addEventListener('submit', (event) => { event.preventDefault(); runSearch($('searchInput').value.trim()) })
$('searchInput').addEventListener('input', () => { if (!$('searchInput').value.trim() && searching) { searching = ''; loadFiles() } })

async function runSearch(query) {
  searching = query
  if (!query) return loadFiles()
  if (!state.remote) return
  const area = $('fileArea')
  let items
  try {
    items = (await api('POST', 'search', { remote: state.remote, query })).items
  } catch (error) { toast(error.message, true); return }
  const head = el('div', { class: 'toolbar', style: 'padding:12px 16px' },
    el('strong', { text: t('searchResults', { n: items.length }) }),
    el('button', { type: 'button', class: 'button ghost', text: t('clearSearch'), onclick: () => { $('searchInput').value = ''; searching = ''; loadFiles() } }))
  if (!items.length) {
    area.replaceChildren(head, el('div', { class: 'empty', text: t('noResults', { q: query }) }))
    return
  }
  const rows = items.map((item) => {
    const folder = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : ''
    return el('tr', {},
      el('td', {}, el('div', { class: 'file-name' },
        el('span', { class: `ficon ${item.isDir ? 'dir' : 'file'}` }, svg(item.isDir ? ICON.folder : ICON.file)),
        el('button', { type: 'button', text: item.name, onclick: () => { searching = ''; $('searchInput').value = ''; state.path = item.isDir ? item.path : folder; save(); loadFiles() } }))),
      el('td', { class: 'path-cell', text: folder ? `${state.remote} / ${folder}` : state.remote }),
      el('td', { class: 'num', text: item.isDir ? '—' : bytes(item.size) }),
    )
  })
  area.replaceChildren(head, el('table', { class: 'files', 'aria-label': t('search') },
    el('thead', {}, el('tr', {}, el('th', { text: t('name') }), el('th', { text: t('folderIn') }), el('th', { class: 'num', text: t('size') }))),
    el('tbody', {}, rows)))
}

// ---- New feature: preview ------------------------------------------------------------

function syncChoice() {
  return {
    mode: document.querySelector('input[name="mode"]:checked').value,
    from: { remote: $('fromRemote').value, path: $('fromPath').value.trim() },
    to: { remote: $('toRemote').value, path: $('toPath').value.trim() },
  }
}

$('previewButton').addEventListener('click', async () => {
  const choice = syncChoice()
  const card = $('previewCard')
  try {
    const { preview } = await api('POST', 'preview', choice)
    const chip = (cls, text) => el('span', { class: `chip ${cls}`, text })
    const line = (cls, mark, name) => el('li', {}, el('span', { class: `mark ${cls}`, text: mark }), el('span', { text: name }))
    const lines = [
      ...preview.copy.map((n) => line('copy', '+', n)),
      ...preview.update.map((n) => line('update', '~', n)),
      ...preview.delete.map((n) => line('delete', '−', n)),
    ]
    const nothing = !preview.copy.length && !preview.update.length && !preview.delete.length
    card.replaceChildren(...[
      el('div', { class: 'preview-head' },
        el('span', { text: t('previewTitle', { route: route({ from: choice.from, to: choice.to }) }) }),
        el('button', { type: 'button', class: 'icon-button', 'aria-label': t('cancel'), text: '×', onclick: () => { card.hidden = true } })),
      el('div', { class: 'chips' },
        chip('copy', t('willCopy', { n: preview.copy.length })),
        chip('update', t('willUpdate', { n: preview.update.length })),
        choice.mode === 'sync' ? chip('delete', t('willDelete', { n: preview.delete.length })) : null,
        chip('same', t('sameCount', { n: preview.same }))),
      nothing ? el('div', { class: 'hint', text: t('nothingToDo') }) : el('ul', { class: 'preview-list', 'aria-label': t('preview') }, lines),
      preview.keep.length ? el('div', { class: 'hint', text: t('keepCount', { n: preview.keep.length }) }) : null,
      el('div', { class: 'hint', text: t('previewNote') }),
    ].filter(Boolean))
    card.hidden = false
  } catch (error) { toast(error.message, true) }
})

// ---- New feature: scheduled syncs ---------------------------------------------------------

async function renderSchedules() {
  const list = $('scheduleList')
  const { schedules } = await api('GET', 'schedules')
  if (!schedules.length) { list.replaceChildren(el('li', { class: 'hint', text: t('noSchedules') })); return }
  list.replaceChildren(...schedules.map((s) => el('li', { class: 'schedule', 'aria-label': `${t('schedules')}: ${route(s)}` },
    el('span', { class: 'badge schedule', text: `${t('every')} ${s.everyMinutes} ${t('minutes')}` }),
    el('div', { class: 'schedule-text' },
      el('div', { class: 'schedule-route', text: `${s.mode === 'copy' ? t('modeCopy').split(/[：–]/)[0].trim() : t('sync')}  ${route(s)}` }),
      el('div', { class: 'schedule-meta', text: `${t('nextRun')}: ${when(s.nextRun)}${s.lastRun ? `  ·  ${t('lastRun')}: ${when(s.lastRun)} ${s.lastStatus ? (t(s.lastStatus) === s.lastStatus ? s.lastStatus : t(s.lastStatus)) : ''}` : ''}` })),
    el('button', { type: 'button', class: 'button ghost', text: t('runNow'), onclick: async () => {
      try { const { job } = await api('POST', 'schedules/run', { id: s.id }); state.job = job; save(); watchJob(); renderSchedules() } catch (e) { toast(e.message, true) }
    } }),
    el('button', { type: 'button', class: 'icon-button', 'aria-label': `${t('deleteSchedule')}: ${route(s)}`, onclick: async () => {
      await api('DELETE', 'schedules', { id: s.id }).catch((e) => toast(e.message, true)); renderSchedules()
    } }, svg(ICON.trash)),
  )))
}

$('scheduleForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  try {
    await api('POST', 'schedules', { ...syncChoice(), everyMinutes: Number($('scheduleEvery').value) })
    renderSchedules()
  } catch (error) { toast(error.message, true) }
})
setInterval(() => { if (state.tab === 'sync') renderSchedules().catch(() => {}) }, 20000)

// ---- Actions for the system agent ---------------------------------------------------

const fail = (code, message) => ({ error: { code, message } })
async function call(run) {
  try { return { ok: true, output: await run() } } catch (error) {
    return fail(error.status === 404 ? 'not_found' : error.status === 409 ? 'exists' : error.status === 400 ? 'invalid_args' : 'failed', error.message)
  }
}
async function waitJob(id, timeoutMs = 120000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const { job } = await api('POST', 'job', { id })
    if (job.status !== 'running' || Date.now() > end) return job
    await new Promise((r) => setTimeout(r, 400))
  }
}
const handlers = {
  list_remotes: () => call(async () => ({ remotes: (await api('GET', 'state')).remotes })),
  create_remote: (a) => call(async () => {
    const out = await api('POST', 'remotes', { name: a.name, folder: a.folder || '' })
    await loadState()
    return out
  }),
  list_files: (a) => call(() => api('POST', 'list', { remote: a.remote, path: a.path || '' })),
  start_sync: (a) => call(async () => {
    const { job } = await api('POST', 'sync', { mode: a.mode || 'sync', from: { remote: a.from, path: a.fromPath || '' }, to: { remote: a.to, path: a.toPath || '' } })
    state.job = job
    save()
    watchJob()
    return { job: a.wait === false ? job : await waitJob(job.id) }
  }),
  get_job: (a) => call(() => api('POST', 'job', { id: a.id })),
  list_history: () => call(async () => ({ history: (await api('GET', 'history')).history.slice(0, 20) })),
  preview_sync: (a) => call(() => api('POST', 'preview', { mode: a.mode || 'sync', from: { remote: a.from, path: a.fromPath || '' }, to: { remote: a.to, path: a.toPath || '' } })),
  search_files: (a) => call(() => api('POST', 'search', { remote: a.remote, query: a.query })),
  list_schedules: () => call(() => api('GET', 'schedules')),
  add_schedule: (a) => call(async () => { const out = await api('POST', 'schedules', { mode: a.mode || 'sync', everyMinutes: a.everyMinutes, from: { remote: a.from, path: a.fromPath || '' }, to: { remote: a.to, path: a.toPath || '' } }); renderSchedules().catch(() => {}); return out }),
}
import('acde:actions').then((module) => {
  const actions = module.actions || module.default
  if (!actions?.handle) return
  for (const [name, run] of Object.entries(handlers)) actions.handle(name, (args) => run(args || {}))
}, () => { /* not on Dopame */ })

// ---- Start ------------------------------------------------------------------------

showTab(state.tab)
loadState().then(() => { loadFiles(); if (state.job) watchJob() }).catch((error) => toast(error.message, true))
