// End-to-end tests in the real Dopame runtime (acdev test). Each test starts with
// an empty app data folder, so every test also covers the first start. The page
// follows the system language, so names are matched in English and Chinese.
import { test, expect } from 'acdev/test'

const NEW_REMOTE = /^(New remote|新建远端)$/

async function makeRemote(app: any, name: string, folder: string) {
  await app.getByRole('button', { name: NEW_REMOTE }).click()
  await app.getByRole('textbox', { name: /^(Name|名称)$/ }).fill(name)
  await app.getByRole('textbox', { name: /^(Folder|文件夹)/ }).fill(folder)
  await app.getByRole('button', { name: /^(Create|创建)$/ }).click()
  await expect(app.getByRole('button', { name: new RegExp(`^${name} \\(`) })).toHaveCount(1)
}

test('a local remote is created and its files are listed', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await expect(app.getByText('Welcome.txt')).toHaveCount(1)
  await app.getByRole('button', { name: 'Photos' }).click()
  await expect(app.getByText('photo-1.bin')).toHaveCount(1)
})

test('remotes are kept after a reload', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await app.reload()
  await expect(app.getByRole('button', { name: /^Docs \(/ })).toHaveCount(1)
})

test('a sync shows its progress and the files arrive', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await makeRemote(app, 'Backup', 'Backup')
  await app.getByRole('tab', { name: /^(Sync|同步)$/ }).click()
  await app.getByRole('combobox', { name: /^(From|从)$/ }).selectOption('Docs')
  await app.getByRole('combobox', { name: /^(To|到)$/ }).selectOption('Backup')
  await app.getByRole('button', { name: /^(Start|开始)$/ }).click()
  await expect(app.getByRole('progressbar')).toHaveCount(1)
  await expect(app.getByText(/^(Done|完成)$/).first()).toBeVisible({ timeout: 30000 })
  await app.getByRole('button', { name: /^Backup \(/ }).click()
  await expect(app.getByText('Welcome.txt')).toHaveCount(1)
  await expect(app.getByRole('button', { name: 'Photos' })).toHaveCount(1)
})

test('the transfer history is kept and shows errors', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await makeRemote(app, 'Backup', 'Backup')
  await app.getByRole('tab', { name: /^(Sync|同步)$/ }).click()
  await app.getByRole('combobox', { name: /^(From|从)$/ }).selectOption('Docs')
  await app.getByRole('textbox', { name: /^(Folder in it|里面的文件夹)/ }).first().fill('No such folder')
  await app.getByRole('combobox', { name: /^(To|到)$/ }).selectOption('Backup')
  await app.getByRole('button', { name: /^(Start|开始)$/ }).click()
  await expect(app.getByText(/^(Failed|失败)$/).first()).toBeVisible({ timeout: 30000 })
  await app.reload()
  await app.getByRole('tab', { name: /^(History|历史)$/ }).click()
  await expect(app.getByText(/^Docs \/ No such folder/)).toHaveCount(1)
  await expect(app.getByText(/^(Failed|失败)$/)).toHaveCount(1)
  await expect(app.getByText(/directory not found/)).toHaveCount(1)
})

test('the agent creates remotes, syncs and reads the history', async ({ app, acde }) => {
  await expect(app!.getByRole('button', { name: NEW_REMOTE })).toBeVisible()
  expect((await acde.action('rclone', 'create_remote', { name: 'Docs', folder: 'Documents' }) as any).ok).toBe(true)
  expect((await acde.action('rclone', 'create_remote', { name: 'Backup', folder: 'Backup' }) as any).ok).toBe(true)
  const listed: any = await acde.action('rclone', 'list_files', { remote: 'Docs' })
  expect(listed.output.items.map((i: any) => i.name)).toContain('Welcome.txt')
  const synced: any = await acde.action('rclone', 'start_sync', { from: 'Docs', to: 'Backup', mode: 'copy' })
  expect(synced.output.job.status).toBe('done')
  const backup: any = await acde.action('rclone', 'list_files', { remote: 'Backup', path: 'Photos' })
  expect(backup.output.items).toHaveLength(6)
  const history: any = await acde.action('rclone', 'list_history', {})
  expect(history.output.history[0].status).toBe('done')
  const missing: any = await acde.action('rclone', 'list_files', { remote: 'Nope' }).catch((e: any) => ({ error: { code: 'thrown', message: String(e) } }))
  expect(missing.error.code).toBe('not_found')
})

// ---- New features ------------------------------------------------------------------

async function twoRemotes(app: any) {
  await makeRemote(app, 'Docs', 'Documents')
  await makeRemote(app, 'Backup', 'Backup')
}

test('new feature: preview lists what a sync would change and changes nothing', async ({ app, acde }) => {
  await twoRemotes(app)
  await app.getByRole('tab', { name: /^(Sync|同步)$/ }).click()
  await app.getByRole('combobox', { name: /^(From|从)$/ }).selectOption('Docs')
  await app.getByRole('combobox', { name: /^(To|到)$/ }).selectOption('Backup')
  await app.getByRole('button', { name: /^(Preview|预演)$/ }).click()
  await expect(app.getByText(/^(8 new|新增 8)$/)).toHaveCount(1)
  await expect(app.getByText('Photos/photo-1.bin')).toHaveCount(1)
  await expect(app.getByText('null', { exact: true })).toHaveCount(0)
  const backup: any = await acde.action('rclone', 'list_files', { remote: 'Backup' })
  expect(backup.output.items).toHaveLength(0)
})

test('new feature: search finds files in sub folders', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await app.getByRole('searchbox', { name: /^(Search files|搜索文件)$/ }).fill('photo-3')
  await app.getByRole('searchbox', { name: /^(Search files|搜索文件)$/ }).press('Enter')
  await expect(app.getByText(/^(1 found|找到 1 个)$/)).toHaveCount(1)
  await app.getByRole('button', { name: 'photo-3.bin' }).click()
  await expect(app.getByText('photo-6.bin')).toHaveCount(1)
})

test('new feature: the size of a remote is shown', async ({ app }) => {
  await makeRemote(app, 'Docs', 'Documents')
  await expect(app.getByText(/^(8 files|8 个文件) · 12 MB$/)).toHaveCount(1)
})

test('new feature: a scheduled sync is kept, runs on demand and shows in the history', async ({ app, acde }) => {
  await twoRemotes(app)
  await app.getByRole('tab', { name: /^(Sync|同步)$/ }).click()
  await app.getByRole('combobox', { name: /^(From|从)$/ }).selectOption('Docs')
  await app.getByRole('combobox', { name: /^(To|到)$/ }).selectOption('Backup')
  await app.getByRole('spinbutton', { name: /^(Minutes between runs|间隔分钟数)$/ }).fill('30')
  await app.getByRole('button', { name: /^(Add with the settings above|按上面的设置添加)$/ }).click()
  await expect(app.getByText(/^(Every 30 minutes|每 30 分钟)$/)).toHaveCount(1)
  await app.reload()
  await app.getByRole('tab', { name: /^(Sync|同步)$/ }).click()
  await expect(app.getByText(/^(Every 30 minutes|每 30 分钟)$/)).toHaveCount(1)
  await app.getByRole('button', { name: /^(Run now|立即运行)$/ }).click()
  await expect(app.getByText(/^(Done|完成)$/).first()).toBeVisible({ timeout: 30000 })
  const history: any = await acde.action('rclone', 'list_history', {})
  expect(history.output.history[0].trigger).toBe('schedule')
  const schedules: any = await acde.action('rclone', 'list_schedules', {})
  expect(schedules.output.schedules[0].lastStatus).toBe('done')
})
