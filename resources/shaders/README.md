# AI upscaling shaders

mpv user shaders used by Settings → Picture → Upscaling → **AI (adaptive)**
(`electron/upscale.js`). They are small neural networks that run on the graphics chip.
They are copied here unmodified, packaged as `resources/shaders`, and loaded by mpv at
runtime.

| Files                                                 | Source                                                                        | Licence                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `FSRCNNX_x2_8-0-4-1.glsl`, `FSRCNNX_x2_16-0-4-1.glsl` | [igv/FSRCNN-TensorFlow](https://github.com/igv/FSRCNN-TensorFlow) release 1.1 | LGPL-3.0-or-later (`LICENSE.LGPL-3.0`, which builds on `LICENSE.GPL-3.0`) |
| `Anime4K_*.glsl`                                      | [bloc97/Anime4K](https://github.com/bloc97/Anime4K) v4.0.1                    | MIT (`LICENSE.Anime4K`)                                                   |

The shaders run only when the picture is upscaled by at least 1.3× (their `//!WHEN`
lines), so they have no effect on 4K streams.
