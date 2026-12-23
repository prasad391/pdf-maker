SHEET MAKER - print sheets and split posters
============================================

RUN
1. Double-click index.html (opens in Chrome or Edge).
2. Choose "Create PDF" or "Create Split PDF".
3. Drop images, or use "Choose images" / "Choose folder".
4. Set the options, check the preview, click the Create button.
   The PDF downloads automatically. (Cancel stops a long job.)

If the pickers do not work when opening the file directly, run ONE of these
inside this folder and open http://localhost:8000
    php -S localhost:8000
    python -m http.server 8000

THE SCREEN
The screen is split in half: options on the left, preview on the right. Use One sheet
/ All sheets, the arrows to change sheet, + and - to zoom, and hover over an
image to see its printed size. Exact-size layouts (14 mm, Polaroid, custom)
start on "Fill" so every print is exactly that size.

CREATE PDF  (many images on each sheet)
Sheet      13x19 (default), 12x18, 11x17, A3+, A3, A4, Letter, or custom
           size in in / mm / cm. Portrait or landscape.
Layout     1 to 12 per page as an equal grid, 25 Polaroid cards (5.4 x 8.6 cm), 14 x 14 mm squares,
           or CUSTOM IMAGE SIZE: type the exact width and height. The app fits
           as many as possible and turns them if more fit that way.
Copies     Copies of each image, or fill a whole page with each image.
Also       Fit or Fill, fill order, auto-rotate, margin, gap, cut marks.

CREATE SPLIT PDF  (one big poster cut into pieces)
Paper      Same choices, including custom. Landscape, portrait, or auto.
Direction  Pieces can be portrait, landscape, or chosen automatically. A piece may
           lie sideways on the paper when more fit that way.
Panel size Full sheet, half sheet, A3, A4, A5, A6, or custom.
Poster size
           - Number of panels (columns / rows, blank = automatic)
           - Finished width and/or height (blank side follows the picture)
           - The image's own print size from its DPI (300 if none is saved)
Several    Each image is its own poster, with its own size and copies. Empty
posters    spaces on a sheet are filled by the next poster. Click "+" in the
           preview to add one.
Join       Edge to edge, or overlap and glue.
Bleed      0 by default: each piece prints at exactly its size (A4 = 210 x 297 mm).
           Raise it to print spare picture around each piece.
Guide      Last page shows where every piece goes (sheet and position number).

HOW TO PRINT AND ASSEMBLE A POSTER
1. Print at "Actual size" / 100%. Never "Fit to page". Print the guide page
   only if you want it.
2. Cut along the cut marks (ruler + blade or a trimmer).
3. Lay the pieces out using the guide page or the labels.
4. Edge to edge: butt the edges and tape from the back.
   Overlap: glue each right / lower piece on top of its neighbour's edge.
Tip: print one sheet first and measure it, to check the printer is not scaling.

QUALITY
- Original: JPEG and PNG data are kept as they are; other formats are stored
  losslessly (transparency becomes white).
- Other settings only shrink images that have more pixels than the DPI needs.

NOTES
- Nothing is uploaded. Everything runs in your browser.
- Files are placed in filename order. Unreadable images are skipped and listed.

FOR DEVELOPERS
js/core.js    layout maths (no page code)     js/pdf.js     PDF writing
js/ui.js      shared page behaviour           js/create.js  Create screen
js/split.js   Split screen                    js/app.js     screen switching
Tests (needs Node):  node --test tests/core.test.js
