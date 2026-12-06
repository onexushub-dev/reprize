"""Where the lab's data lives since the 2026-12-06 reorganisation (docs/modelos/README.md).

- Ball labels: docs/modelos/<model>/{treino,teste}/marcacoes/<clip>.<mode>.json (other sports: _outros-esportes/<sport>/...).
  The label's "video" stays relative to _lab (ROOT), as in clips.txt.
- Models: <model>/modelo/{producao,historico}/ (the app's and the kept ones), then _lab/lab/models/ (bases such as
  yolox_*, SAM, and every new candidate a training run writes).
- Training crops: <model>/treino/recortes/<set>, then _lab/lab/train/<set> (new sets are written there).
New files go where the clip's video is: a clip under <model>/treino/ gets its label in <model>/treino/marcacoes/.
"""
from __future__ import annotations

import glob
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))  # docs/modelos/_lab
MODELOS = os.path.dirname(ROOT)  # docs/modelos
SPORT_DIR = {"basquete": "bola-basquete", "beachTennis": "bola-beach-tennis", "tenis": "bola-tenis",
             "volei": "_outros-esportes/volei", "voleiPraia": "_outros-esportes/volei-praia",
             "futevolei": "_outros-esportes/futevolei", "society": "_outros-esportes/society"}


def _clips() -> dict:
    rows = {}
    with open(os.path.join(HERE, "clips.txt")) as f:
        for line in f:
            if line.strip() and not line.startswith("#") and "|" in line:
                p = line.strip().split("|")
                rows[p[0]] = (p[1], p[4] if len(p) > 4 else "")
    return rows


def _model_folder(video: str, sport: str) -> tuple[str, str]:
    """(model folder relative to MODELOS, 'treino' or 'teste') for a clip, from where its video is."""
    parts = os.path.normpath(video).split(os.sep)
    if parts and parts[0] == "..":
        parts = parts[1:]
    if len(parts) > 2 and parts[0] == "_outros-esportes":
        return f"{parts[0]}/{parts[1]}", parts[2] if parts[2] in ("treino", "teste") else "teste"
    if len(parts) > 1 and parts[0].startswith("bola-"):
        return parts[0], parts[1] if parts[1] in ("treino", "teste") else "teste"
    if sport in SPORT_DIR:
        return SPORT_DIR[sport], "teste"
    return "_lab/lab/avulsas", "sem-clipe"  # a clip that is not in clips.txt


def label_dirs() -> list[str]:
    return sorted(glob.glob(os.path.join(MODELOS, "*", "*", "marcacoes")) +
                  glob.glob(os.path.join(MODELOS, "_outros-esportes", "*", "*", "marcacoes")))


def label_path(name: str, mode: str = "ball") -> str:
    """The clip's label file: the existing one, else where a new one goes (next to the clip's video)."""
    fn = f"{name}.{mode}.json"
    for d in label_dirs():
        p = os.path.join(d, fn)
        if os.path.exists(p):
            return p
    video, sport = _clips().get(name, ("", ""))
    folder, role = _model_folder(video, sport)
    return os.path.join(MODELOS, folder, role, "marcacoes", fn)


def all_labels(mode: str = "ball") -> list[str]:
    return sorted(p for d in label_dirs() for p in glob.glob(os.path.join(d, f"*.{mode}.json")))


def model_dirs() -> list[str]:
    return sorted(glob.glob(os.path.join(MODELOS, "*", "modelo", "*"))) + [os.path.join(ROOT, "lab", "models")]


def model_path(path: str) -> str:
    """A model given as a path (lab/models/x.onnx, as the scripts and their docs still write it) or a file name:
    the path itself when it exists, else the same file name in a model folder, else the path unchanged."""
    for p in (path, os.path.join(ROOT, path)):
        if os.path.exists(p):
            return p
    name = os.path.basename(path)
    for d in model_dirs():
        if os.path.exists(os.path.join(d, name)):
            return os.path.join(d, name)
    return path


def kept_model(stem: str) -> str | None:
    """The kept copy (docs/modelos/<model>/modelo/...) of a model named stem (.onnx or .pth), if there is one."""
    for d in glob.glob(os.path.join(MODELOS, "*", "modelo", "*")):
        for ext in (".onnx", ".pth"):
            if os.path.exists(os.path.join(d, stem + ext)):
                return os.path.join(d, stem + ext)
    return None


def train_dirs() -> list[str]:
    return sorted(glob.glob(os.path.join(MODELOS, "*", "treino", "recortes"))) + [os.path.join(ROOT, "lab", "train")]


def train_set(name: str) -> str:
    """A training set's folder (lab/train/<set> or just <set>): where it is, else lab/train/<set> for a new one."""
    name = os.path.basename(os.path.normpath(name))
    for d in train_dirs():
        if os.path.isdir(os.path.join(d, name)):
            return os.path.join(d, name)
    return os.path.join(ROOT, "lab", "train", name)


def train_glob(pattern: str) -> list[str]:
    """Training sets matching a pattern such as 'btpl-tenis-own-t-*', in every training folder."""
    pattern = os.path.basename(os.path.normpath(pattern))
    return sorted(p for d in train_dirs() for p in glob.glob(os.path.join(d, pattern)) if os.path.isdir(p))


if __name__ == "__main__":  # for the shell scripts: python3 caminhos.py label|model|train|trainglob <arg>
    import sys
    kind, arg = sys.argv[1], sys.argv[2]
    if kind == "label":
        print(label_path(arg))
    elif kind == "model":
        print(model_path(arg))
    elif kind == "train":
        print(train_set(arg))
    elif kind == "trainglob":
        print(" ".join(train_glob(arg)))
