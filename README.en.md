# Rclone for Dopame OS

[中文](README.md) | English

> Status: migration done, waiting for the organizers' review (2026-12-04). Packaged with acdev 1.2.3 (`acdev check`, `acdev build`); the end-to-end tests pass in the real runtime, twice in a row (see "End-to-end tests"). It was also installed and opened in a Dopame OS VM on the organizers' 12/03 stable image (`dopameos-20261203T125313Z`); the interface and backend work.

[rclone](https://github.com/rclone/rclone) as a Dopame app with a real interface: create local folder remotes, browse files, sync one folder to another with live progress, and see the transfer history with its errors.

## Original project

| Item | Value |
|---|---|
| Project | rclone, a command-line file sync tool |
| Version | v1.76.0 (released 2026-11-06) |
| License | MIT (see `LICENSE`, copied as is from rclone's `COPYING`) |
| Part used | the official Linux x86_64 `rclone` binary, through its remote control server `rclone rcd` |

`bin/linux-x64/rclone` is the binary from the official release `rclone-v1.76.0-linux-amd64.zip`, unchanged. Its SHA256 matches the official `SHA256SUMS`; see "Updating rclone" for the download, check and unzip steps.

## Install

```sh
git clone https://github.com/0x00-Migration/app-rclone-Emma-yyuan.git
cd app-rclone-Emma-yyuan
acdev build          # builds .acde/, no network needed
acdev install        # installs it into Dopame OS
```

Open the app and use it: no extra dependencies, configuration or commands. On first start the app creates `Files/Documents` in its data folder (a few sample files and a 12 MB `Photos` folder) and an empty `Files/Backup`, so a sync can be tried right away.

## What changed and why

The original is a command-line tool. The interface here is new (`index.html`, `src/main.js`, `src/style.css`), and the backend is a new thin layer (`src/server.js`).

| Change | Why |
|---|---|
| The backend starts the remote control server with `rclone rcd` on the app's own Unix socket (in `ACDE_APP_SOCKETS`), with `--rc-no-auth` | No TCP port, so other apps cannot connect; only the current user can open the socket folder, so no password is needed |
| `--rc-web-gui` is not used | It downloads its web interface from the internet, and the app must not depend on the internet |
| Pages can only call fixed backend routes (`/api/...`), and the backend forwards them to a few fixed rclone methods | Pages cannot run arbitrary rclone commands |
| A remote can only be a folder inside the app's `Files` folder; paths that leave it are refused (`../` does not work) | All data stays in the app data folder |
| The config `rclone.conf`, the cache and the transfer history `history.json` are all in `ACDE_APP_DATA` | Remotes and history survive closing the app |
| Syncs run as async jobs (`_async`); the backend reads `job/status` and `core/stats` every 0.5 s, and when a job ends it writes the result and the per-file records (`core/transferred`) to the history | rclone keeps its job list only in memory, so it is gone when it stops |
| A job still running when the app closed is recorded as "Interrupted" on the next start | The history never stays "Running" forever |
| If rclone exits unexpectedly, the backend starts it again after 1 s | The interface does not hang |
| Chinese and English interface following the system language; light and dark following the system | |

### Bundled programs and communication

| Program | How it is bundled | Communication |
|---|---|---|
| `rclone` v1.76.0 (static Linux x86_64 binary, about 86 MB) | `backend.files: ["bin"]`, copied with its executable bit at build time | the backend uses `fetch(..., { unix })` over the Unix socket `ACDE_APP_SOCKETS/rclone-rc-<pid>.sock` |

No services are installed on site.

Memory: the app sets heapMb: 1024 in cde.config.jsonc; the sandbox memory cap is 4 × heapMb, which is 4 GiB (FAQ Q19; 1 GiB without it).

## Core functions and how to verify

1. **Create a local folder remote**
   - Click **+** next to "Remotes" on the left → name `Docs`, type "Local folder", folder `Documents` → Create.
   - Verify: `Docs` appears on the left with `Files/Documents` under it. Close and reopen the app; it is still there.
2. **Browse a remote's files and folders**
   - Click `Docs` on the left → the "Files" tab lists `Photos`, `Notes.md` and `Welcome.txt` with sizes and modified times.
   - Click `Photos` to enter it; the path above becomes `Docs › Photos`; click `Docs` to go back. "New folder" creates a folder in the current place.
3. **Sync a folder to another remote with live progress**
   - Create another remote `Backup` with the folder `Backup`.
   - "Sync" tab: from `Docs` to `Backup`, mode "Sync" or "Copy" → Start.
   - Verify: in the card below, the progress bar and percentage, transferred size, file count, speed, time left and the file being copied all change; at the end it says "Done". Open `Backup`: the files are there.
4. **Transfer history and errors**
   - The "History" tab lists every transfer: result, start time, size, file count, error count and duration; "Details" lists each file.
   - An error example: in a sync, type a folder name that does not exist (like `No such folder`) in the "From" sub folder → the result is "Failed", and the red box shows rclone's error `directory not found`. Close and reopen: the record is still there.

## New features

The original has only a command line. These 4 are new in this app; each has an interface, an action the system agent can call and an end-to-end test.

1. **Preview**: click **Preview** on the "Sync" tab to see which files this sync would add, update or delete (green +, blue ~, red −) and how many are already the same. It only looks and changes nothing (rclone `operations/check`). Copy mode never deletes, so extra files in "To" are only counted.
   - Verify: preview from `Docs` to the empty `Backup` → "8 new" and 8 file names; open `Backup`, it is still empty.
   - action: `preview_sync`
2. **Search files**: type a file name in the box at the top right of the "Files" tab and press Enter; it searches the whole remote, sub folders included, and shows where each result is; click a result to go to its folder.
   - Verify: search `photo-3` in `Docs` → "1 found" in `Docs / Photos`; click it to enter `Photos`.
   - action: `search_files`
3. **Remote size**: the "Files" tab shows next to the path how many files the remote has and how much space they take (rclone `operations/size`).
   - Verify: open `Docs` → "8 files · 12 MB".
4. **Scheduled syncs**: below the "Sync" tab, use the chosen "From", "To" and mode to sync automatically every few minutes (1–1440). Schedules are kept in `schedules.json` in the app data folder and survive restarts; they run on time while the app is open, and a missed run happens once on the next start. Each can be run now or deleted. Scheduled jobs are marked "Scheduled" in the history.
   - Verify: add "every 30 minutes" → it appears in the list; close and reopen, it is still there; click "Run now" → done, and the first history entry is marked "Scheduled".
   - actions: `add_schedule`, `list_schedules`

## Callable (actions)

`acde.config.jsonc` declares 10 actions, answered by the page through `acde:actions`.

| action | Does | Read only | Changes or deletes data |
|---|---|---|---|
| `list_remotes` | Lists remotes and their folders | yes | No |
| `create_remote` | Creates a local remote for a folder in Files (an existing name returns an error, nothing is overwritten) | no | No |
| `list_files` | Lists a folder in a remote | yes | No |
| `start_sync` | Sync or copy; by default waits for it to finish (`wait: false` answers at once) | no | Yes: sync mode deletes files in the target that the source does not have, copy mode overwrites files with the same name in the target |
| `get_job` | A job's state and live progress | yes | No |
| `list_history` | The last 20 transfers with results and errors | yes | No |
| `preview_sync` | Preview: which files would be added, updated or deleted | yes | No |
| `search_files` | Find files in a remote by name | yes | No |
| `list_schedules` | Lists scheduled syncs with next and last run | yes | No |
| `add_schedule` | Adds a scheduled sync (every 1–1440 minutes) | no | Yes: the default sync mode deletes extra files in the target on every run, copy mode overwrites files with the same name |

Actions marked "Yes" carry `"destructive": true` in `acde.config.jsonc`; when the agent calls one, Dopame stops at a system confirm dialog first (FAQ Q22). The others run directly.

```sh
acdev action rclone create_remote '{"name":"Docs","folder":"Documents"}'
acdev action rclone create_remote '{"name":"Backup","folder":"Backup"}'
acdev action rclone start_sync '{"from":"Docs","to":"Backup","mode":"copy"}'
acdev action rclone list_history
```

A missing remote returns the error `not_found`; a duplicate name `exists`; bad arguments `invalid_args`.

### How to test each action (for the system agent's review)

Call them in this order on a freshly installed app. On first start the app has made `Files/Documents` (8 files, 12 MB, 6 of them in `Photos`) and an empty `Files/Backup`.

| Step | action | Core function | Test data | Expected result |
|---|---|---|---|---|
| 1 | `create_remote` | 1. create a local folder remote | `{"name":"Docs","folder":"Documents"}` | `{"remote":{"name":"Docs","type":"local","folder":"Documents"}}`; **Docs** appears on the left |
| 2 | `create_remote` | 1. create a local folder remote | `{"name":"Backup","folder":"Backup"}` | `{"remote":{"name":"Backup",…}}`; **Backup** appears on the left |
| 3 | `list_remotes` | 1. remotes kept after reopening | `{}` | `remotes` has `Docs` and `Backup` |
| 4 | `list_files` | 2. browse files and folders | `{"remote":"Docs"}` | `items` has the folder `Photos` and the files `Notes.md` and `Welcome.txt`, with sizes and times |
| 5 | `preview_sync` | new feature: preview | `{"from":"Docs","to":"Backup","mode":"copy"}` | `copy` lists 8 files, `update` and `delete` are empty; `Backup` is still empty |
| 6 | `start_sync` | 3. sync to another remote | `{"from":"Docs","to":"Backup","mode":"copy"}` | answers when it is done: `job.status` is `done`, `job.files` is `8`, `job.errors` is `0`; the "Sync" tab shows the progress and "Done" |
| 7 | `list_files` | 3. the files arrived | `{"remote":"Backup"}` | the same 3 items as step 4 |
| 8 | `list_history` | 4. transfer history | `{}` | the first entry is `Docs → Backup` with `status` `done` |
| 9 | `start_sync` | 4. errors | `{"from":"Docs","fromPath":"No such folder","to":"Backup","mode":"copy"}` | `job.status` is `failed` and `job.error` has `directory not found`; it is the first entry of `list_history` |
| 10 | `get_job` | 3. progress | `{"id":"<job.id from step 6>"}` | that job's result, bytes and files transferred |
| 11 | `search_files` | new feature: search | `{"remote":"Docs","query":"photo-3"}` | `items` has only `Photos/photo-3.bin` |
| 12 | `add_schedule` | new feature: scheduled sync | `{"from":"Docs","to":"Backup","mode":"copy","everyMinutes":30}` | `{"schedule":{…,"everyMinutes":30}}`; it appears below the "Sync" tab |
| 13 | `list_schedules` | new feature: scheduled sync kept | `{}` | has the schedule from step 12, with its next run |
| 14 | `list_files` | errors | `{"remote":"Nope"}` | error `not_found` |

`start_sync` in "sync" mode deletes extra files in the target, so the system asks the user first; use "copy" (`"mode":"copy"`) for testing.


### The system agent can operate the UI

The agent works through the roles and names in the page's semantic tree (names below are for the English interface; the interface follows the system language):

- Left side: **New remote** is a button; each remote is a button named like "remote name (folder)"; the delete button next to each remote is named "Delete remote: name".
- The tabs **Files / Sync / History** are `tab`s.
- Files tab: **Search files** is a search box; **Refresh** and **New folder** are buttons; the file list is a table named "Files", and every folder and file is a button named after it.
- Sync tab: **From** and **To** are selects, each with a "Folder in it (optional)" text box; the two modes are radios; **Preview** and **Start** are buttons; the progress bar is a `progressbar` named "Progress"; for scheduled syncs, "Minutes between runs" is a number box, **Add with the settings above** is a button, and each schedule has a "Delete scheduled sync: route" button.
- New remote dialog: the **Name**, **Type** and **Folder** inputs have names, **Create** and **Cancel** are buttons, and an error message is an `alert`.
- History tab: **Clear history** is a button; each record is an `article` named "route status".
- The message at the bottom is a `status` region.

The end-to-end tests use these same names (`e2e/app.e2e.ts` finds controls by role and name, never by pixel position).
## End-to-end tests

`e2e/app.e2e.ts` runs in the real runtime, and each test starts with an empty data folder. Run twice in a row with acdev 1.2.3, all pass:

| Test | Checks |
|---|---|
| Create a remote and browse | create `Docs`, see the sample files, enter `Photos` |
| Remotes survive a reload | no data lost |
| Sync | a progress bar appears, "Done" is shown, the files are in `Backup` |
| History and errors | a sync from a missing folder fails; after a reload the record and its reason are still there |
| Agent actions | create_remote, list_files, start_sync, list_history, and the not_found error |
| New feature: preview | 8 new files listed, the target folder untouched |
| New feature: search | finds a file in a sub folder; clicking it opens that folder |
| New feature: size | shows "8 files · 12 MB" |
| New feature: scheduled sync | still there after a reload, Run now finishes, history marked "Scheduled" |
| Action table | calls the steps of "How to test each action" in order; every result is the one the table gives |

```sh
acdev test
```

## Differences from the original

- The original is a command-line tool; this is a graphical app. It uses a part of rclone: local folder remotes, browsing, sync and copy, preview (`operations/check`), search, size, job progress and the transfer history.
- Cloud remotes (S3, Google Drive, …) cannot be created, and `mount`, `serve` and `crypt` have no interface.
- A remote can only be a folder inside the app's `Files` folder, not anywhere else on the system.
- rclone's own web interface (`--rc-web-gui`) is not used, because it downloads itself from the internet.
- Scheduled syncs are added by this app and run only while the app is open; the original has no scheduler of its own.
- The config `rclone.conf` and the transfer history are in the app data folder, not in the original's default `~/.config/rclone`.

## Known issues

- Only "local folder" remotes are supported, which is what the task asks for. rclone's cloud remotes need sign-in and the internet, and have no interface here.
- When syncing many small files, progress refreshes every 0.5 s.
- Data: closing and reopening the app keeps its data (the remotes, transfer history and schedules in the app data folder). Verified in a Dopame VM (image dopameos-20261205: the data was there after quitting the app and after restarting the session). Memory: without heapMb the cap is 1 GiB, with heapMb: 1024 it is 4 GiB (FAQ Q19); this app sets `heapMb: 1024`, so the cap is 4 GiB.
- To develop and test on Windows, put the Windows `rclone.exe` in `bin/win32-x64/` (that folder is not in the repository, see below). Dopame OS only uses `bin/linux-x64/rclone`.

## Updating rclone

```sh
v=v1.76.0
curl -fsSLO https://github.com/rclone/rclone/releases/download/$v/rclone-$v-linux-amd64.zip
curl -fsSLO https://github.com/rclone/rclone/releases/download/$v/SHA256SUMS
grep "rclone-$v-linux-amd64.zip" SHA256SUMS | sha256sum -c -
unzip -j rclone-$v-linux-amd64.zip "rclone-$v-linux-amd64/rclone" -d bin/linux-x64/
chmod +x bin/linux-x64/rclone
```

## AI tools

- Kiro (Claude): wrote the backend, interface, end-to-end tests and this README; a person checked each step and tested in the real runtime.
