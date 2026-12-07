package tv.onyx.app

import android.content.Context
import android.view.Gravity
import android.view.SurfaceView
import android.widget.FrameLayout
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import android.graphics.Color
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView

/**
 * The video, below the pages. A SurfaceView (not a TextureView) so HDR10 and Dolby
 * Vision go to the TV untouched. Placed by mpv-style margin ratios: all 0 = the
 * whole screen; the mini-player / trailer preview is a rectangle the menus leave
 * see-through (src/lib/store.js setVideoHole).
 */
@UnstableApi
class VideoLayer(context: Context) : FrameLayout(context) {
    val surface = SurfaceView(context)
    private val frame = AspectRatioFrameLayout(context).apply { resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT }
    private val subtitles = SubtitleView(context).apply {
        setApplyEmbeddedStyles(true)
        setApplyEmbeddedFontSizes(false)
        setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * 1.15f)
    }
    private val box = FrameLayout(context)
    private var margins = floatArrayOf(0f, 0f, 0f, 0f) // left, top, right, bottom

    init {
        frame.addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        box.addView(frame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
        box.addView(subtitles, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(box, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun setAspect(width: Int, height: Int, pixelRatio: Float) {
        if (width > 0 && height > 0) frame.setAspectRatio(width * pixelRatio / height)
    }

    fun setCues(cues: List<Cue>) = subtitles.setCues(cues)

    /** Settings → Subtitles: size (mpv's sub-scale) and a box behind the text or an outline. */
    fun setSubStyle(scale: Float? = null, box: Boolean? = null) {
        scale?.let { subtitles.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * 1.15f * it.coerceIn(0.5f, 2.5f)) }
        box?.let {
            subtitles.setStyle(
                CaptionStyleCompat(
                    Color.WHITE,
                    if (it) Color.argb(0xB3, 0, 0, 0) else Color.TRANSPARENT,
                    Color.TRANSPARENT,
                    if (it) CaptionStyleCompat.EDGE_TYPE_NONE else CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                    Color.BLACK,
                    null,
                ),
            )
        }
    }

    /** One side of the mpv-style margins (0..1 of the screen). */
    fun setMargin(side: String, ratio: Float) {
        val i = when (side) {
            "left" -> 0
            "top" -> 1
            "right" -> 2
            "bottom" -> 3
            else -> return
        }
        margins[i] = ratio.coerceIn(0f, 0.95f)
        requestLayout()
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l
        val h = b - t
        val left = (margins[0] * w).toInt()
        val top = (margins[1] * h).toInt()
        val right = w - (margins[2] * w).toInt()
        val bottom = h - (margins[3] * h).toInt()
        val bw = (right - left).coerceAtLeast(1)
        val bh = (bottom - top).coerceAtLeast(1)
        if (box.measuredWidth != bw || box.measuredHeight != bh) {
            box.measure(MeasureSpec.makeMeasureSpec(bw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(bh, MeasureSpec.EXACTLY))
        }
        box.layout(left, top, left + bw, top + bh)
        // Smaller picture (mini-player): smaller subtitles too.
        subtitles.visibility = if (bw < w * 0.6f) INVISIBLE else VISIBLE
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        val bw = (w - (margins[0] + margins[2]) * w).toInt().coerceAtLeast(1)
        val bh = (h - (margins[1] + margins[3]) * h).toInt().coerceAtLeast(1)
        box.measure(MeasureSpec.makeMeasureSpec(bw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(bh, MeasureSpec.EXACTLY))
    }
}
