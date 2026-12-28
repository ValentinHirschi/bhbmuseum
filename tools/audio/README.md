# Sons du musée

Les deux scripts demandent Python 3 avec numpy et scipy, et un ffmpeg avec
libmp3lame (`--ffmpeg CHEMIN`, sinon celui de `.local/fftools`). Leur résultat
est déterministe.

| Script | Source | Résultat |
| --- | --- | --- |
| `master.py` | `.local/audio/*.wav` | `public/weather/*.mp3` |
| `cello.py` | `.local/cello-doux/*.aif` | `public/cello/pizz-*.mp3` |

## Violoncelle, cordes pincées

    python3 tools/audio/cello.py --fetch

`--fetch` télécharge les enregistrements manquants (70 Mo). La provenance et la
licence sont dans `public/cello/LICENCE.txt`. Le script affiche pour chaque note
la durée, le niveau, l'attaque et l'accord, et s'arrête si l'accord dévie.

Dans `src/ambience.ts`, `CELLO` règle le niveau de l'instrument et `WET` la part
de réverbération.
