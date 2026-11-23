"""Write a small synthetic run in RFdiffusion3's trajectory format, to try tools/prep_rfd3_trajectory.py and the
trajectory player without a real run. NOT a model's output: the "binder" is a designed protein from the PDB placed
by hand against a target, and its "trajectory" is noise that settles onto it.

    python tools/demo_rfd3_run.py OUT_DIR [--designs 2]

Downloads PDB 1FIN (CDK2 and Cyclin A) and 2A3D (alpha3D, a designed three-helix bundle) from RCSB, and writes, per
design K, the three files RFdiffusion3 writes with dump_trajectories=True:

    demo_cdk2_cyclina2_b<K>_0_model_0.cif.gz            the final design: chain A the binder, B CDK2, C Cyclin A
    demo_cdk2_cyclina2_b<K>_0_noisy_model_0.cif.gz      100 models: the clean estimate at each step
    demo_cdk2_cyclina2_b<K>_0_denoised_model_0.cif.gz   100 models: the noisy state at each step

with the models stored last step first, as RFdiffusion3 stores them (the file names are also RFdiffusion3's:
"noisy_model" holds the clean estimates). Needs gemmi and numpy.
"""

import argparse
import gzip
import urllib.request
from pathlib import Path

import gemmi
import numpy as np

PREFIX = "demo_cdk2_cyclina2_"
FRAMES = 100
BACKBONE = ("N", "CA", "C", "O", "CB")


def fetch(code, cache):
    path = cache / f"{code}.cif.gz"
    if not path.exists():
        urllib.request.urlretrieve(f"https://files.rcsb.org/download/{code}.cif.gz", path)
    st = gemmi.read_structure(str(path))
    st.setup_entities()
    st.remove_hydrogens()
    st.remove_ligands_and_waters()
    st.remove_alternative_conformations()
    return st


def chain_atoms(chain, names=None):
    """[(residue name, seq id, atom name, element, xyz)] of a chain's amino acids."""
    out = []
    for r in chain:
        if not gemmi.find_tabulated_residue(r.name) or not gemmi.find_tabulated_residue(r.name).is_amino_acid():
            continue
        for a in r:
            if names is None or a.name in names:
                out.append((r.name, r.seqid.num, a.name, a.element.name, np.array(a.pos.tolist())))
    return out


def rotation(rng):
    q = rng.normal(size=4)
    q /= np.linalg.norm(q)
    w, x, y, z = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def place(binder, targets, rng, toward):
    """Rotate and slide the binder against the targets: the pose with the most Cα within 8 Å of the targets' Cα, at
    the closest offset with no heavy atoms nearer than 3 Å. `toward` (0..1) leans the pose from Cyclin A to CDK2."""
    tgt = np.array([a[4] for t in targets for a in t])
    tgt_ca = [np.array([a[4] for a in t if a[2] == "CA"]) for t in targets]
    centre = tgt.mean(0)
    # the interface between the two targets: their Cα within 10 Å of each other
    d = np.linalg.norm(tgt_ca[0][:, None] - tgt_ca[1][None], axis=-1)
    i, j = np.nonzero(d < 10)
    site = (1 - toward) * tgt_ca[1][j].mean(0) + toward * tgt_ca[0][i].mean(0)
    normal = site - centre
    normal /= np.linalg.norm(normal)
    xyz = np.array([a[4] for a in binder])
    own = xyz - xyz.mean(0)
    ca = np.array([a[2] == "CA" for a in binder])
    best = None
    for _ in range(60):
        r = rotation(rng)
        body = own @ r.T
        for off in np.arange(6.0, 40.0, 0.5):
            pos = body + site + normal * off
            if np.linalg.norm(pos[:, None] - tgt[None], axis=-1).min() >= 3.0:
                break
        contacts = (np.linalg.norm(pos[ca][:, None] - np.concatenate(tgt_ca)[None], axis=-1) < 8).any(1).sum()
        if best is None or contacts > best[0]:
            best = (contacts, pos)
    return best[1]


def write_models(path, frames, binder, targets):
    """A multi-model mmCIF: every model has the binder (chain A, at the frame's coordinates) and the targets."""
    st = gemmi.Structure()
    for k, xyz in enumerate(frames):
        model = gemmi.Model(k + 1)
        for name, atoms, coords in [("A", binder, xyz)] + [(c, t, None) for c, t in zip("BC", targets)]:
            chain = gemmi.Chain(name)
            residue = None
            for n, (resname, num, atom, element, pos) in enumerate(atoms):
                if residue is None or residue.seqid.num != num:
                    if residue is not None:
                        chain.add_residue(residue)
                    residue = gemmi.Residue()
                    residue.name, residue.seqid = resname, gemmi.SeqId(num, " ")
                a = gemmi.Atom()
                a.name, a.element = atom, gemmi.Element(element)
                p = coords[n] if coords is not None else pos
                a.pos = gemmi.Position(*map(float, p))
                residue.add_atom(a)
            chain.add_residue(residue)
            model.add_chain(chain)
        st.add_model(model)
    st.setup_entities()
    doc = st.make_mmcif_document()
    with gzip.open(path, "wt") as f:
        f.write(doc.as_string())


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--designs", type=int, default=2)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    complex_ = fetch("1FIN", args.out)
    targets = [chain_atoms(complex_[0]["A"]), chain_atoms(complex_[0]["B"])]       # CDK2, Cyclin A
    binder = chain_atoms(fetch("2A3D", args.out)[0]["A"], BACKBONE)                 # alpha3D backbone + CB
    residues = sorted({a[1] for a in binder})
    owner = np.array([residues.index(a[1]) for a in binder])

    for k in range(args.designs):
        rng = np.random.default_rng(20261123 + k)
        final = place(binder, targets, rng, toward=k / max(1, args.designs - 1))
        centre = final.mean(0)
        # each residue starts somewhere in a 9 Å cloud round the final centre and drifts onto its place along a
        # smoothly wandering path; its atoms keep their shape, so every frame still has whole residues
        start = centre + rng.normal(scale=9.0, size=(len(residues), 3))
        wander = np.cumsum(rng.normal(scale=0.6, size=(FRAMES, len(residues), 3)), axis=0)
        wander -= np.linspace(0, 1, FRAMES)[:, None, None] * wander[-1]              # ends where it should
        res_centre = np.array([final[owner == i].mean(0) for i in range(len(residues))])
        clean, noisy = [], []
        for f in range(FRAMES):
            s = (f / (FRAMES - 1)) ** 1.6                                              # settles late, like sampling
            s = s * s * (3 - 2 * s)
            shift = (1 - s) * (start - res_centre) + (1 - s) * wander[f]
            frame = final + shift[owner]
            clean.append(frame)
            noisy.append(frame + rng.normal(scale=3.0 * (1 - s) + 0.05, size=frame.shape))
        design = f"b{k}_0_model_0"
        write_models(args.out / f"{PREFIX}{design}.cif.gz", [final], binder, targets)
        write_models(args.out / f"{PREFIX}{design.replace('_model_', '_noisy_model_')}.cif.gz", clean[::-1], binder, targets)
        write_models(args.out / f"{PREFIX}{design.replace('_model_', '_denoised_model_')}.cif.gz", noisy[::-1], binder, targets)
        print(f"{design}: binder of {len(residues)} residues, {FRAMES} frames, written (last step first)")


if __name__ == "__main__":
    main()
