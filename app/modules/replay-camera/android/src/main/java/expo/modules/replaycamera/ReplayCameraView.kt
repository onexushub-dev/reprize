package expo.modules.replaycamera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.view.Surface
import android.view.TextureView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** Live preview of the replay session. Must be mounted before startSession so the camera streams into it. */
class ReplayCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  /** This view's own surface and frame grabber, so a view that goes away only takes back what is its own. */
  private var ownSurface: Surface? = null
  private var ownGrab: (() -> Bitmap?)? = null
  private val texture = TextureView(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    surfaceTextureListener = object : TextureView.SurfaceTextureListener {
      override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
        st.setDefaultBufferSize(1920, 1080)
        val mine = Surface(st)
        val grab = { if (isAvailable) getBitmap(640, 360) else null }
        ownSurface = mine
        ownGrab = grab
        ReplayEngine.previewSurface = mine
        ReplayEngine.previewBitmap = grab
        ReplayEngine.previewChanged()
      }

      override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
        // After an Activity relaunch the old screen goes last: the engine may hold the new screen's surface by then.
        if (ReplayEngine.previewSurface === ownSurface) ReplayEngine.previewSurface = null
        if (ReplayEngine.previewBitmap === ownGrab) ReplayEngine.previewBitmap = null
        ownSurface?.release()
        ownSurface = null
        ownGrab = null
        return true
      }

      override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) = Unit
      override fun onSurfaceTextureUpdated(st: SurfaceTexture) = Unit
    }
  }

  init {
    addView(texture)
  }
}
