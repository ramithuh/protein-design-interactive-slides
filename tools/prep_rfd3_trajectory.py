"""RFdiffusion3 generation trajectories for the trajectory player (web/addons/trajectory.js): one or more designs,
each a panel, played on one clock.

    python tools/prep_rfd3_trajectory.py talks/<talk>/data/my_traj.json \\
        --panel RUN_DIR b2_0_model_7 "Baseline input" \\
        --panel OTHER_RUN_DIR b0_0_model_3 "Eight hotspots" \\
        --binder A --targets B C --target-labels CDK2 "Cyclin A2" --hotspots B:14 B:33 B:89 \
        --panel-hotspots 2 B:14 B:17 B:33 C:283          # a panel whose input had other hotspots

RUN_DIR is a run's output folder, written with dump_trajectories=True: per design, the final structure
`<prefix><design>.cif.gz` and two files of one model per step, `<prefix><design with _noisy_model_>.cif.gz` (the
clean estimate at each step: what --path clean, the default, reads) and `..._denoised_model_...` (the noisy state:
--path noisy). The prefix is found from the folder. The models are put in time order by which end matches the final
structure, so the stored order does not matter. Try it without a run: tools/demo_rfd3_run.py writes a synthetic one.

Every panel's targets are fitted onto the first panel's (they are fixed within a run, so the panels line up), and the
whole is turned so the first panel's final complex is widest across the screen. Per frame: the binder's Cα, its
secondary structure from Cα geometry alone (Biotite P-SEA; early frames are noise, not a protein), and the residue
pairs between binder and each target within 5 Å over N, CA, C, O and CB. The targets are drawn once, as cartoons.
Binder coordinates are stored as int16 in units of 0.02 Å, base64. Writes <out>.json and <out>.js
(window.DATA["<out stem>"]). Needs gemmi, numpy and biotite.
"""

import argparse
import base64
import json
import re
from pathlib import Path

import biotite.structure as struc
import gemmi
import numpy as np

QUANT = 0.02
CONTACT_A = 5.0
CONTACT_ATOMS = ("N", "CA", "C", "O", "CB")


def residues(model, chain):
    return [r for r in model[chain] if r.find_atom("CA", "*")]


def ca_of(model, chain):
    return np.array([r.find_atom("CA", "*").pos.tolist() for r in residues(model, chain)])


def kabsch(a, b):
    """R, t with a @ R.T + t ~ b (rows are points)."""
    ca, cb = a.mean(0), b.mean(0)
    u, _, vt = np.linalg.svd((a - ca).T @ (b - cb))
    d = np.sign(np.linalg.det(vt.T @ u.T))
    r = vt.T @ np.diag([1, 1, d]) @ u.T
    return r, cb - ca @ r.T


def pseudo_sse(ca):
    """'H' helix, 'E' strand, 'C' other per residue, from Cα alone (Biotite P-SEA)."""
    a = struc.AtomArray(len(ca))
    a.chain_id[:], a.res_id, a.res_name[:], a.atom_name[:], a.element[:] = "A", np.arange(1, len(ca) + 1), "ALA", "CA", "C"
    a.coord = ca
    return "".join({"a": "H", "b": "E"}.get(x, "C") for x in struc.annotate_sse(a))


def ca_frame(ca, i):
    """(tangent, bend, normal) at residue i from its neighbours' Cα; must match frameAt() in web/addons/cartoon.js."""
    i = min(max(i, 1), len(ca) - 2)
    t = ca[i + 1] - ca[i - 1]
    t = t / np.linalg.norm(t)
    b = 2 * ca[i] - ca[i - 1] - ca[i + 1]
    b = b - t * (t @ b)
    b = b / np.linalg.norm(b)
    return t, b, np.cross(t, b)


def contact_atoms(model, chain):
    """xyz and residue index of the contact atoms of a chain."""
    xyz, owner = [], []
    for k, r in enumerate(residues(model, chain)):
        for a in r:
            if a.name in CONTACT_ATOMS:
                xyz.append(a.pos.tolist())
                owner.append(k)
    return np.array(xyz), np.array(owner)


def pairs(bx, bo, tx, to):
    """Binder-target residue pairs with any contact atoms within CONTACT_A."""
    d = np.linalg.norm(bx[:, None] - tx[None], axis=-1) < CONTACT_A
    i, j = np.nonzero(d)
    return len(set(zip(bo[i].tolist(), to[j].tolist())))


def find_files(run, design, path):
    finals = [f for f in run.glob(f"*{design}.cif.gz") if not re.search(r"_(noisy|denoised)_model_", f.name)]
    assert len(finals) == 1, f"{run}: expected one final file for {design}, found {[f.name for f in finals]}"
    final = finals[0]
    tag = "_noisy_model_" if path == "clean" else "_denoised_model_"
    traj = final.with_name(final.name.replace("_model_", tag))
    assert traj.exists(), f"no trajectory file {traj.name} (was the run written with dump_trajectories=True?)"
    return final, traj


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--panel", nargs=3, action="append", required=True, metavar=("RUN_DIR", "DESIGN", "LABEL"))
    ap.add_argument("--path", choices=["clean", "noisy"], default="clean")
    ap.add_argument("--binder", default="A")
    ap.add_argument("--targets", nargs="+", default=["B", "C"])
    ap.add_argument("--target-labels", nargs="+")
    ap.add_argument("--hotspots", nargs="*", default=[], metavar="CHAIN:RESNUM", help="marked on every panel")
    ap.add_argument("--panel-hotspots", nargs="+", action="append", default=[], metavar="N CHAIN:RESNUM",
                    help="panel N's own hotspots (1-based), in place of --hotspots for that panel")
    args = ap.parse_args()
    labels = args.target_labels or args.targets
    assert len(labels) == len(args.targets), "one label per target chain"

    panels, ref_targets, frame_rot, frame_centre, target_data = [], None, None, None, None
    for run, design, label in args.panel:
        run = Path(run)
        final_file, traj_file = find_files(run, design, args.path)
        final = gemmi.read_structure(str(final_file))[0]
        models = list(gemmi.read_structure(str(traj_file)))
        bfinal = ca_of(final, args.binder)
        # time order: the end that matches the final structure is the last step
        first, last = (np.sqrt(((ca_of(m, args.binder) - bfinal) ** 2).sum(1).mean()) for m in (models[0], models[-1]))
        reversed_ = first < last
        if reversed_:
            models = models[::-1]
        tca = np.concatenate([ca_of(final, c) for c in args.targets])
        if ref_targets is None:
            ref_targets = tca
            r, t = np.eye(3), np.zeros(3)
            # the view: centred on the final complex, its widest axis across the screen, the next one up
            allca = np.concatenate([tca, bfinal])
            frame_centre = allca.mean(0)
            _, vecs = np.linalg.eigh(np.cov((allca - frame_centre).T))
            x, y = vecs[:, 2], vecs[:, 1]
            frame_rot = np.array([x, y, np.cross(x, y)])
        else:
            assert len(tca) == len(ref_targets), f"{design}: its targets differ in length from the first panel's"
            r, t = kabsch(tca, ref_targets)
            fit = np.sqrt((((tca @ r.T + t) - ref_targets) ** 2).sum(1).mean())
            assert fit < 1.0, f"{design}: its targets differ from the first panel's by {fit:.2f} Å after fitting"
        to_view = lambda xyz: ((xyz @ r.T + t) - frame_centre) @ frame_rot.T

        # targets: drawn once, from the first panel's final structure
        if target_data is None:
            target_data = []
            for c, lab in zip(args.targets, labels):
                rs = residues(final, c)
                ca = to_view(ca_of(final, c))
                dirs = []
                for k, res in enumerate(rs):
                    cpos, opos = res.find_atom("C", "*"), res.find_atom("O", "*")
                    d = (np.array(opos.pos.tolist()) - np.array(cpos.pos.tolist())) @ r.T @ frame_rot.T if cpos and opos else np.array([0, 0, 1.0])
                    d = d / (np.linalg.norm(d) or 1)
                    tt, bb, nn = ca_frame(ca, k)
                    dirs.append([round(float(d @ tt), 3), round(float(d @ bb), 3), round(float(d @ nn), 3)])
                target_data.append({"chain": c, "label": lab, "nums": [res.seqid.num for res in rs],
                                    "ca": np.round(ca, 2).tolist(), "ss": pseudo_sse(ca), "dir": dirs})

        # the binder, per frame: Cα, secondary structure, contacts with each target
        target_atoms = [contact_atoms(final, c) for c in args.targets]
        cas, ss, counts = [], [], {c: [] for c in args.targets}
        for m in models:
            bca = ca_of(m, args.binder)
            cas.append(to_view(bca))
            ss.append(pseudo_sse(bca))
            bx, bo = contact_atoms(m, args.binder)
            for c, (tx, to) in zip(args.targets, target_atoms):
                counts[c].append(pairs(bx, bo, tx, to))
        cas = np.array(cas)
        q = np.round(cas / QUANT)
        assert np.abs(q).max() < 32767, "coordinates out of int16 range"
        drift = max(np.abs(np.concatenate([ca_of(m, c) for c in args.targets]) @ r.T + t - ref_targets).max() for m in models[:: max(1, len(models) // 10)])
        panels.append({
            "label": label, "run": run.name, "design": design, "file": traj_file.name,
            "stored_last_step_first": bool(reversed_), "residues": int(cas.shape[1]),
            "coords": base64.b64encode(q.astype("<i2").tobytes()).decode(), "ss": ss, "contacts": counts,
            "start_rmsd_to_final": round(float(max(first, last)), 2), "end_rmsd_to_final": round(float(min(first, last)), 3),
        })
        print(f"{label}: {design}, {len(models)} frames x {cas.shape[1]} binder residues "
              f"({'stored last step first' if reversed_ else 'stored in time order'}); "
              f"start {max(first, last):.1f} Å from final, end {min(first, last):.2f} Å; targets drift {drift:.2f} Å; "
              f"final pairs {', '.join(f'{lab} {counts[c][-1]}' for c, lab in zip(args.targets, labels))}")

    frames = {len(p["ss"]) for p in panels}
    assert len(frames) == 1, f"panels have different frame counts: {frames}"
    def resolve(spec):
        out = []
        for h in spec:
            c, num = h.split(":")
            ti = args.targets.index(c)
            assert int(num) in target_data[ti]["nums"], f"hotspot {h}: no residue {num} in chain {c} of the run's files"
            out.append([ti, target_data[ti]["nums"].index(int(num))])
        return out
    hotspots = resolve(args.hotspots)
    for spec in args.panel_hotspots:
        k = int(spec[0]) - 1
        assert 0 <= k < len(panels), f"--panel-hotspots {spec[0]}: there are {len(panels)} panels"
        panels[k]["hotspots"] = resolve(spec[1:])
    out = {"format": "rfd3-trajectory/1", "path": args.path, "frames": frames.pop(), "quant": QUANT,
           "contact_A": CONTACT_A, "contact_atoms": list(CONTACT_ATOMS), "panels": panels, "targets": target_data,
           "hotspots": hotspots, "sse": "Biotite P-SEA from Cα per frame (early frames are noise, not a protein)"}
    args.out.write_text(json.dumps(out))
    args.out.with_suffix(".js").write_text(
        f"(window.DATA = window.DATA || {{}})[{json.dumps(args.out.stem)}] = {json.dumps(out)};\n")
    print(f"-> {args.out.with_suffix('.js')} ({args.out.with_suffix('.js').stat().st_size / 1e3:.0f} kB)")


if __name__ == "__main__":
    main()
