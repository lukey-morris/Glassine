package probe
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.*
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.*
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.ui.*
class Probe : ComponentActivity() {
    private var case by mutableStateOf("none")
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); case = i.getStringExtra("case")!! }
    override fun onCreate(b: Bundle?) { super.onCreate(b); case = intent.getStringExtra("case") ?: "none"
        val shine = Brush.horizontalGradient(0f to Color.Black.copy(alpha = .3f), .14f to Color.Black.copy(alpha = .04f), .27f to Color.White.copy(alpha = .3f), .44f to Color.White.copy(alpha = 0f), .78f to Color.Black.copy(alpha = .03f), 1f to Color.Black.copy(alpha = .36f), startX = 6f, endX = 86f)
        setContent { Column(Modifier.padding(60.dp)) {
            Text("case $case")
            val m = Modifier.size(200.dp)
            when (case) {
                "bed" -> Box(m.bed(false))
                "radial" -> Box(m.drawBehind { drawRect(Brush.radialGradient(0.4f to Color.White, 0.76f to Color.Cyan, 1f to Color.Gray, center = Offset(100f, 100f), radius = 300f)) })
                "shine" -> Box(m.drawBehind { scale(4f, 4f, Offset.Zero) { drawRect(shine, Offset(9f, 26f), Size(74f, 88f)) } })
                "shineround0" -> Box(m.drawBehind { scale(4f, 4f, Offset.Zero) { drawRoundRect(shine, Offset(9f, 26f), Size(74f, 88f), CornerRadius(0f)) } })
                "shineround" -> Box(m.drawBehind { scale(4f, 4f, Offset.Zero) { drawRoundRect(shine, Offset(6f, 15f), Size(80f, 11f), CornerRadius(4f)) } })
                "vertical" -> Box(m.drawBehind { drawRect(Brush.verticalGradient(listOf(Color.Red, Color.Blue), 25f, 115f)) })
                "four" -> Box(m.drawBehind { drawRect(Brush.horizontalGradient(0f to Color.Black, .2f to Color.Red, .6f to Color.White, 1f to Color.Blue)) })
                "clip" -> Box(m.clip(RoundedCornerShape(14.dp)).background(Color.Red))
                "ruler" -> Ruler(36, 6, listOf(0f to "0", 1f to "36"), .3f)
                "faded" -> Box(m.fadedEdges().drawBehind { drawRect(Color.Red) })
                "can" -> Canister("Kodak Portra 400", 400, "35mm", 92.dp)
                "hp5" -> Canister("Ilford HP5 Plus", 400, "35mm", 92.dp)
                "pin" -> Canister("Kodak Tri-X 400", 400, "35mm", 92.dp)
                "roll" -> Canister("Kodak Portra 400", 400, "120", 92.dp)
                "many" -> for (f in listOf("Ilford HP5 Plus","Kodak Portra 400","Kodak Gold 200","Fujifilm Velvia 50")) Row { Canister(f, 400, "35mm", 58.dp); Canister(f, 100, "120", 58.dp); Canister(f, 100, "sheet", 58.dp) }
            }
        } } }
}
