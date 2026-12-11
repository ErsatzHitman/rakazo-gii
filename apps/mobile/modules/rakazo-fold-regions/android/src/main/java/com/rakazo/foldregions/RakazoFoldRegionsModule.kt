package com.rakazo.foldregions

import android.app.Activity
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private const val FIRST_REPORT_TIMEOUT_MS = 500L

// Only a feature that separates the window is a region the layout must avoid.
private fun regionsIn(info: WindowLayoutInfo, density: Float): List<Map<String, Double>> =
  info.displayFeatures
    .filterIsInstance<FoldingFeature>()
    .filter { it.isSeparating }
    .map {
      mapOf(
        "x" to it.bounds.left / density.toDouble(),
        "y" to it.bounds.top / density.toDouble(),
        "width" to it.bounds.width() / density.toDouble(),
        "height" to it.bounds.height() / density.toDouble(),
      )
    }

class RakazoFoldRegionsModule : Module() {
  private var scope: CoroutineScope? = null
  private var observing = false

  override fun definition() = ModuleDefinition {
    Name("RakazoFoldRegions")
    Events("onChange")

    AsyncFunction("getRegions") Coroutine { ->
      val activity = appContext.currentActivity
      val reported: List<Map<String, Double>>? =
        if (activity == null) null
        else withContext(Dispatchers.Main) {
          withTimeoutOrNull(FIRST_REPORT_TIMEOUT_MS) { regions(activity).first() }
        }
      reported ?: emptyList()
    }

    OnStartObserving {
      observing = true
      startCollecting()
    }
    OnStopObserving {
      observing = false
      stopCollecting()
    }
    OnActivityEntersForeground {
      if (observing) startCollecting()
    }
    OnActivityDestroys { stopCollecting() }
    OnDestroy {
      observing = false
      stopCollecting()
    }
  }

  private fun regions(activity: Activity) =
    WindowInfoTracker.getOrCreate(activity)
      .windowLayoutInfo(activity)
      .map { regionsIn(it, activity.resources.displayMetrics.density) }

  @Synchronized
  private fun startCollecting() {
    stopCollecting()
    val activity = appContext.currentActivity ?: return
    val own = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    scope = own
    own.launch {
      regions(activity).distinctUntilChanged().collect {
        sendEvent("onChange", mapOf("regions" to it))
      }
    }
  }

  @Synchronized
  private fun stopCollecting() {
    scope?.cancel()
    scope = null
  }
}
