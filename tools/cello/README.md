# Violoncelle 4/4

Modèle paramétrique original, sans luthier ni instrument de référence précis. Caisse 755 mm (340, 230 et 440 mm de large), éclisses 118 mm, longueur vibrante 692 mm. Sans support : la salle le couche de 26° contre la chaise du musicien (`src/music-arrangement.json`). Aucune photographie, texture ou géométrie tierce n'est distribuée.

Depuis la racine du projet, avec Python (numpy, scipy, matplotlib, Pillow) et Blender 5.3 :

```sh
python3 tools/cello/textures.py             # bois et vernis, environ 20 s
python3 tools/cello/model.py                # géométrie et occlusion, environ 12 s
python3 tools/cello/model.py --brouillon    # sans l'occlusion, 3 s
```

- `shape.py` : contour, voûtes et ouïes. Le galbe est celui d'une membrane tendue dans la gorge ; `python3 tools/cello/shape.py` en trace le contrôle dans `.local/cello/outline.png`.
- `mesh.py` : surfaces à normales analytiques et écriture du GLB.
- `model.py` : assemblage, en millimètres dans le repère de la caisse, puis inclinaison et pose au sol. Écrit `public/cello/cello.glb`, une géométrie par matière.
- `occlusion.py` : occlusion ambiante par sommet, lancée par `model.py` dans Blender.
- `textures.py` : `table`, `back` et leur relief, plus un carreau d'érable raccordable de 320 mm.

La couleur de sommet porte la teinte du vernis (rvb) et l'occlusion (alpha). `src/cello.ts` n'applique cette dernière qu'à la lumière ambiante et aux reflets.

Les longueurs vibrantes des cordes sont construites dans `src/cello.ts`. Leurs extrémités sont recopiées de l'affichage final de `model.py` (`Sillet`, `Chevalet`), comme l'inclinaison, la pique et la longueur de la touche : modifier les deux fichiers ensemble. Le volume de clic suit aussi ces cotes.

Pour la compression, garder des normales sur 12 bits : `meshopt({ level: 'medium', quantizeNormal: 12, … })`. Le niveau `high` les limite à 8 bits, ce qui marque les reflets du vernis.
