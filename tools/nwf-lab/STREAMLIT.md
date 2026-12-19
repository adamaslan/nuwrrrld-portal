# nwf-lab Streamlit — start, stop, restart

The app is `tools/nwf-lab/app.py`. It runs in the `nwf-lab` mamba env on
**http://localhost:8501**.

Credentials come from `~/code/nuwrrrld-portal/.env.local`. The app reads that
file each time it starts (`nwf_lab/config.py`), so the running process holds
no secrets that aren't also on disk. Stopping it loses only the browser
session state: the fetched bundle and the "API calls this session" counter.

---

## Quick start — one paste

Paste this into any terminal. It loads mamba, activates `nwf-lab`, goes to
the app folder and starts the app in that tab. If the app is already
running, it opens the browser and doesn't start a second copy.

```bash
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/conda.sh && \
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/mamba.sh && \
mamba activate nwf-lab && \
cd ~/code/nuwrrrld-portal/tools/nwf-lab && \
if curl -s http://localhost:8501/_stcore/health | grep -q ok; then
  echo "already running → http://localhost:8501"; open http://localhost:8501
else
  streamlit run app.py --server.port 8501
fi
```
Expect `Local URL: http://localhost:8501`, and a browser tab opens. The tab
stays busy while the app runs. Press **Ctrl-C** to stop it.

**Background version.** The app keeps running after you close the terminal,
and its log goes to `runs/streamlit.log`:

```bash
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/conda.sh && \
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/mamba.sh && \
mamba activate nwf-lab && \
cd ~/code/nuwrrrld-portal/tools/nwf-lab && mkdir -p runs && \
if curl -s http://localhost:8501/_stcore/health | grep -q ok; then
  echo "already running"
else
  nohup streamlit run app.py --server.headless true --server.port 8501 > runs/streamlit.log 2>&1 &
  sleep 4
fi
curl -s http://localhost:8501/_stcore/health && echo " ← healthy" && open http://localhost:8501
```
Expect `ok ← healthy`, and the browser opens. To stop it later:

```bash
pkill -f 'streamlit run app.py'
```

The sections below explain each step.

---

## Check: is it running?

```bash
curl -s http://localhost:8501/_stcore/health; echo
pgrep -fl 'streamlit run app.py'
```
Expect `ok`, then one or two processes: a `mamba run` wrapper and the
`streamlit` python process. No output from `curl` and nothing from `pgrep`
means it's stopped.

---

## Activate the mamba env

Do this in every new terminal tab before running anything in this folder:

```bash
mamba activate nwf-lab
```

Verify:

```bash
echo $CONDA_DEFAULT_ENV && which streamlit
```
Expect `nwf-lab`, then
`/opt/homebrew/Caskroom/miniforge/base/envs/nwf-lab/bin/streamlit`.

If you get `mamba activate` errors such as `Run 'mamba init' to be able to
run mamba activate`, the shell hook isn't loaded. Your `~/.zshrc` normally
loads it. To load it into the current shell, run:

```bash
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/conda.sh && \
source /opt/homebrew/Caskroom/miniforge/base/etc/profile.d/mamba.sh && \
mamba activate nwf-lab
```

If `which streamlit` shows a path outside `envs/nwf-lab`, you're in a
different env, usually `base`. Run `mamba activate nwf-lab` again. Don't
`pip install streamlit` into `base` to make the error go away.

Leave the env when you're done:

```bash
mamba deactivate
```

If the env doesn't exist yet (`EnvironmentNameNotFound`), create it once:

```bash
mamba env create -f ~/code/nuwrrrld-portal/tools/nwf-lab/environment.yml
```

---

## Start

### Option A — foreground (one terminal tab; Ctrl-C stops it)

With the env activated (see above):

```bash
cd ~/code/nuwrrrld-portal/tools/nwf-lab
streamlit run app.py --server.port 8501
```
Expect `Local URL: http://localhost:8501`. A browser tab opens.

To run it without activating the env first, use this instead:

```bash
cd ~/code/nuwrrrld-portal/tools/nwf-lab
mamba run -n nwf-lab streamlit run app.py --server.port 8501
```

### Option B — background (survives closing the terminal, logs to a file)

```bash
cd ~/code/nuwrrrld-portal/tools/nwf-lab && mkdir -p runs && \
nohup /opt/homebrew/Caskroom/miniforge/base/envs/nwf-lab/bin/streamlit run app.py \
  --server.headless true --server.port 8501 > runs/streamlit.log 2>&1 &
```
This calls the env's `streamlit` binary directly instead of going through
`mamba run`, which buffers output and would leave the log file empty.
`runs/` is gitignored.

Verify it came up (give it ~3 seconds):

```bash
sleep 3; curl -s http://localhost:8501/_stcore/health; echo
```
Expect `ok`. Then open http://localhost:8501.

Follow the log:

```bash
tail -f ~/code/nuwrrrld-portal/tools/nwf-lab/runs/streamlit.log
```

---

## Stop

If it's running in the foreground, press **Ctrl-C** in that tab.

Otherwise, stop it from any terminal:

```bash
pkill -f 'streamlit run app.py'
```

This matches both the `mamba run` wrapper and the streamlit process. It
only matches Streamlit apps started as `app.py`, so if another Streamlit
project is running under that same filename, use the port-based stop instead:

```bash
lsof -ti tcp:8501 | xargs kill
```

Verify it stopped:

```bash
pgrep -fl 'streamlit run app.py' || echo stopped
```
Expect `stopped`.

---

## Restart

Run Stop, then Start. As one paste, with background start:

```bash
pkill -f 'streamlit run app.py'; sleep 2
cd ~/code/nuwrrrld-portal/tools/nwf-lab && mkdir -p runs && \
nohup /opt/homebrew/Caskroom/miniforge/base/envs/nwf-lab/bin/streamlit run app.py \
  --server.headless true --server.port 8501 > runs/streamlit.log 2>&1 &
sleep 3; curl -s http://localhost:8501/_stcore/health; echo
```
Expect `ok`.

You don't need to restart after editing `app.py` or `nwf_lab/`: Streamlit
watches the files and shows **Rerun** in the top-right corner of the page.
You do need to restart after you change `.env.local` or the mamba env.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Port 8501 is already in use` | An old instance is still running. Run **Stop**, then start again. |
| `EnvironmentNameNotFound: nwf-lab` | Create the env once: `mamba env create -f ~/code/nuwrrrld-portal/tools/nwf-lab/environment.yml` |
| `command not found: streamlit` or `ModuleNotFoundError` | The env isn't active. Run `mamba activate nwf-lab`, then check `which streamlit` (see **Activate the mamba env**). |
| `FINNHUB_API_KEY not set` on a live fetch | Check that the key exists (prints the name only): `grep -oE '^FINNHUB_API_KEY=' ~/code/nuwrrrld-portal/.env.local`. To work without keys, pick **Fixture** in the app. |
| Page loads but stays blank or spins | Read the log: `tail -50 ~/code/nuwrrrld-portal/tools/nwf-lab/runs/streamlit.log` |

For the CLI, tests, and offline replay, see [README.md](README.md).
