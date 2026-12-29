package com.lukeymorris.glassine

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.view.View
import android.widget.RemoteViews
import android.widget.Toast
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.net.toUri
import com.lukeymorris.glassine.core.GlanceRoll
import com.lukeymorris.glassine.core.glance
import com.lukeymorris.glassine.ui.apertureText
import com.lukeymorris.glassine.ui.dotted
import com.lukeymorris.glassine.ui.shutterText

// Logging without opening the app: the widget, the Quick Settings tile and the shortcut on the app's icon.
// Android starts the app's own process for these, so they use the same notebook as the screens.

private val Context.store get() = (applicationContext as GlassineApp).store
private const val ROLL = "roll"
private const val LOG = "com.lukeymorris.glassine.LOG"
private const val UNDO = "com.lukeymorris.glassine.UNDO"
private const val NO_ROLL = "There's no roll to log. Load one in Glassine first."
private fun logged(r: GlanceRoll) = "Shot ${r.shots} logged on ${r.place}" + if (r.back == null) "" else ", ${r.film}"

/** Brings widgets up to date. The tile looks for itself whenever it's shown. */
fun showOutside(context: Context, store: Store) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    for (id in manager.getAppWidgetIds(ComponentName(context, RollWidget::class.java))) manager.updateAppWidget(id, rollWidget(context, store, id, manager.getAppWidgetOptions(id)))
}

private fun rollWidget(context: Context, store: Store, id: Int, options: Bundle): RemoteViews {
    val rolls = store.library.glance
    val camera = store.settings.widgetCamera(id)
    val roll = if (camera == null) rolls.firstOrNull() else rolls.firstOrNull { it.cameraId == store.notebook.current(camera) }
    fun open(data: String?) = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).apply { if (data != null) { action = Intent.ACTION_VIEW; setData(data.toUri()) } }, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val v = RemoteViews(context.packageName, R.layout.widget_roll)
    v.setViewVisibility(R.id.widget_empty, if (roll == null) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.widget_filled, if (roll == null) View.GONE else View.VISIBLE)
    if (roll == null) { v.setOnClickPendingIntent(R.id.widget, open(null)); return v }

    fun send(what: String) = PendingIntent.getBroadcast(
        context, roll.id, Intent(context, ShotReceiver::class.java).setAction(what).putExtra(ROLL, roll.id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val wide = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) >= 220
    val undo = store.canUndoOutside(roll.id)
    v.setOnClickPendingIntent(R.id.widget, open("glassine://roll/${roll.id}"))
    v.setTextViewText(R.id.widget_camera, roll.place)
    v.setTextViewText(R.id.widget_film, roll.film)
    v.setTextViewText(R.id.widget_count, "${roll.shots}")
    v.setTextViewText(R.id.widget_all, roll.exposures?.let { "/ $it" } ?: "")
    v.setContentDescription(R.id.widget_shot, "${roll.shots}${roll.exposures?.let { " of $it" } ?: ""} shot")
    v.setViewVisibility(R.id.widget_progress, if (wide || roll.exposures == null) View.GONE else View.VISIBLE)
    v.setProgressBar(R.id.widget_progress, roll.exposures ?: 1, roll.shots, false)
    // The room under the count has the undo after a shot from here, or what the next shot carries over.
    val lens = roll.lens?.let { Regex("""\d+([-–]\d+)? ?mm""").find(it)?.value ?: it }
    v.setTextViewText(R.id.widget_settings, listOf(apertureText(roll.aperture), roll.shutter?.let(::shutterText), lens).dotted())
    v.setViewVisibility(R.id.widget_settings, if (wide && !undo) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.widget_undo, if (wide && undo) View.VISIBLE else View.GONE)
    v.setTextViewText(R.id.widget_undo, "Undo ${roll.shots}")
    v.setOnClickPendingIntent(R.id.widget_undo, send(UNDO))
    v.setViewVisibility(R.id.widget_log, if (wide) View.VISIBLE else View.GONE)
    v.setTextViewText(R.id.widget_next, "${roll.shots + 1}")
    v.setContentDescription(R.id.widget_log, "Log shot ${roll.shots + 1}")
    v.setOnClickPendingIntent(R.id.widget_log, send(LOG))
    return v
}

/** How far through the roll you are, with a button that logs a shot when it's wide enough. */
class RollWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = showOutside(context, context.store)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = manager.updateAppWidget(id, rollWidget(context, context.store, id, options))
    override fun onDeleted(context: Context, ids: IntArray) { for (id in ids) context.store.settings.setWidgetCamera(id, null) }
}

/** The widget's buttons. */
class ShotReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(ROLL, 0)
        if (intent.action == UNDO) context.store.undoOutside(id)
        else if (intent.action == LOG && context.store.logOutside(id) == null) showOutside(context, context.store) // the roll was finished meanwhile
    }
}

/** For Quick Settings, which also opens over the lock screen. */
class LogShotTile : TileService() {
    override fun onStartListening() = show(store.library.glance.firstOrNull()?.let { "${it.place}, ${it.shots} shot" })
    override fun onClick() {
        val r = store.logOutside()
        show(r?.let { "Shot ${it.shots} logged" })
        Toast.makeText(this, r?.let(::logged) ?: NO_ROLL, Toast.LENGTH_SHORT).show()
    }
    private fun show(detail: String?) {
        val tile = qsTile ?: return
        tile.state = if (detail == null) Tile.STATE_UNAVAILABLE else Tile.STATE_INACTIVE
        if (Build.VERSION.SDK_INT >= 29) tile.subtitle = detail ?: "No roll loaded"
        tile.updateTile()
    }
}

/** What the shortcut starts. It shows nothing but a short message. */
class LogShotActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Toast.makeText(this, store.logOutside()?.let(::logged) ?: NO_ROLL, Toast.LENGTH_SHORT).show()
        finish()
    }
}

/** On a long press of the app's icon. It can also be put on the home screen, or on the phone's own shortcut button where it has one. */
fun addShortcut(context: Context) {
    val log = ShortcutInfoCompat.Builder(context, "log").setShortLabel("Log a shot").setIcon(IconCompat.createWithResource(context, R.drawable.shortcut_log))
        .setIntent(Intent(context, LogShotActivity::class.java).setAction(Intent.ACTION_VIEW).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)).build()
    runCatching { ShortcutManagerCompat.setDynamicShortcuts(context, listOf(log)) } // Android refuses while the phone is still locked after starting
}
