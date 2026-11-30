# Running the GEDI hands-on in SEPAL

Based on the SEPAL documentation (docs.sepal.io, read 28 Nov 2026); not yet tried on a real SEPAL account. Each step says what you should see, so you can tell where it fails. The same notebook also runs in Google Colab (see the workshop website), so SEPAL is optional.

**Time needed:** about 20 minutes, plus waiting for SEPAL to approve your resource request. **Request resources early:** approval is manual and the docs give no time frame.

## 1. Create an account
1. Go to https://sepal.io and choose **Launch → Sign up**.
2. Fill in the form, confirm your e-mail and set a password.
3. You do **not** need to connect Google Earth Engine for this notebook.

## 2. Request resources (essential)
A new account starts with **0 USD of instance time and 0 GB of storage**. Until that changes, the tools stay switched off.

1. Click the **user report** button at the bottom right (it shows `$ 0/h`), then **Request additional resources**.
2. Ask for a little, e.g. **USD 10/month of instance spending** and **2 GB of storage** (the notebook and data are under 20 MB).
3. Explain, e.g.: *"Hands-on session (Jupyter notebook, GEDI biomass) at the regional workshop on biomass estimation from space-based data, Vientiane, 8 Dec 2026."*
4. Wait for approval ("reviewed on a case-by-case basis").

## 3. Open JupyterLab
1. Click the **wrench icon (Apps)**, then **JupyterLab**. SEPAL starts the smallest machine (`t1`), which is enough. Startup "can take up to five minutes".
2. To stop it later: hourly-cost button → **Sessions** → trashcan icon. Idle machines also stop by themselves.

## 4. Get the notebooks
Open a terminal (**File → New → Terminal**) and run (the website address is on the workshop page):
```
mkdir -p ~/gedi && cd ~/gedi
wget -q <website>/notebook/LAO_GEDI_handson.ipynb
wget -q <website>/notebook/00_setup_check.ipynb
```
Then in the file browser open the `gedi` folder and **upload `workshop_nfi_data.zip`** into it (up-arrow icon). You should see the two notebooks and the zip.

## 5. Run the setup check
Open **`00_setup_check.ipynb`** → **Run → Run All Cells**. You should see:

| # | You should see | If not |
|---|---|---|
| 1 | a version table with **OK** in every row (the first run installs the map package, ~30 s) | do step 6 |
| 2 | a **slider** whose number changes when you drag it | widgets don't work in this JupyterLab: reload the page once; if still not, note it |
| 3 | a small **map** of Laos with three dots | reload the browser page once (a newly installed widget library needs it); else step 6 |
| 4 | a small **bar chart** | step 6 |

## 6. Only if step 5 failed: a separate environment
SEPAL recommends **uv** environments:
```
uv venv ~/envs/gedi --python 3.12
source ~/envs/gedi/bin/activate
uv pip install pandas pyarrow geopandas matplotlib ipywidgets lonboard==0.13.0 ipykernel
python -m ipykernel install --user --name gedi --display-name "GEDI hands-on"
```
Then **Kernel → Change Kernel… → GEDI hands-on** and rerun the check.

## 7. Run the hands-on notebook
Open **`LAO_GEDI_handson.ipynb`** → **Run → Run All Cells**. The first cell downloads the public data and unpacks the NFI zip (under a minute). Check:
- **Task A:** the map shows footprints and white NFI dots; the *Colour by* buttons recolour them.
- **Task B:** choosing a plot flies the map to it; **Reveal** draws two charts.
- **Tasks C and D** show charts and tables.

## For the workshop
- Participants with SEPAL follow steps 3–7; others use **Google Colab** (link on the website).
- Ask the SEPAL presenters whether participants' accounts already have resources, and whether lonboard can be preinstalled.
- Back-up: the map explorer needs no account; run the notebook from your own laptop on the projector.
