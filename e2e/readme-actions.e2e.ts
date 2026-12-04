// Runs the steps of the README table "How to test each action" in order and checks
// the expected results, so the table stays true.
import { test, expect } from 'acdev/test'

test('the README action table: every step gives the result it says', async ({ app, acde }) => {
  const call = (name: string, args: any) => acde.action('rclone', name, args) as Promise<any>
  await expect(app.getByRole('tab', { name: /^(Files|文件)$/ })).toHaveCount(1)

  const docs = await call('create_remote', { name: 'Docs', folder: 'Documents' })
  expect(docs.output.remote).toMatchObject({ name: 'Docs', type: 'local', folder: 'Documents' })
  expect((await call('create_remote', { name: 'Backup', folder: 'Backup' })).output.remote.name).toBe('Backup')
  expect((await call('list_remotes', {})).output.remotes.map((r: any) => r.name).sort()).toEqual(['Backup', 'Docs'])

  const files = (await call('list_files', { remote: 'Docs' })).output.items.map((i: any) => i.name).sort()
  expect(files).toEqual(['Notes.md', 'Photos', 'Welcome.txt'])

  const preview = (await call('preview_sync', { from: 'Docs', to: 'Backup', mode: 'copy' })).output.preview
  expect(preview.copy).toHaveLength(8)
  expect(preview.update).toHaveLength(0)
  expect(preview.delete).toHaveLength(0)
  expect((await call('list_files', { remote: 'Backup' })).output.items).toHaveLength(0)

  const job = (await call('start_sync', { from: 'Docs', to: 'Backup', mode: 'copy' })).output.job
  expect(job).toMatchObject({ status: 'done', files: 8, errors: 0 })
  expect((await call('list_files', { remote: 'Backup' })).output.items.map((i: any) => i.name).sort()).toEqual(files)
  const history = (await call('list_history', {})).output.history
  expect(history[0]).toMatchObject({ status: 'done', from: { remote: 'Docs' }, to: { remote: 'Backup' } })

  const bad = (await call('start_sync', { from: 'Docs', fromPath: 'No such folder', to: 'Backup', mode: 'copy' })).output.job
  expect(bad.status).toBe('failed')
  expect(bad.error).toContain('directory not found')
  expect((await call('list_history', {})).output.history[0].id).toBe(bad.id)

  const got = (await call('get_job', { id: job.id })).output
  expect(JSON.stringify(got)).toContain('"done"')

  const found = (await call('search_files', { remote: 'Docs', query: 'photo-3' })).output.items
  expect(found.map((i: any) => i.path)).toEqual(['Photos/photo-3.bin'])

  const schedule = (await call('add_schedule', { from: 'Docs', to: 'Backup', mode: 'copy', everyMinutes: 30 })).output.schedule
  expect(schedule.everyMinutes).toBe(30)
  const schedules = (await call('list_schedules', {})).output.schedules
  expect(schedules.some((s: any) => s.id === schedule.id && s.nextRun)).toBe(true)

  const missing: any = await call('list_files', { remote: 'Nope' }).catch((e: any) => ({ error: { message: String(e?.message ?? e) } }))
  expect(missing.error.code).toBe('not_found')
})
