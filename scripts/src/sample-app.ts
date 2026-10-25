// Sample Android projects used by the smoke test and send-sample.

export const sampleApp = {
  name: "Smoke Test App",
  applicationId: "com.apkbuilder.smoketest",
  permissions: ["VIBRATE"],
  icon: { text: "Hi!", backgroundColor: "#00796B" },
  files: [
    {
      path: "app/src/main/java/com/apkbuilder/smoketest/MainActivity.kt",
      content: `package com.apkbuilder.smoketest

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Celebration
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class Snapshot(val count: Int)

class CounterViewModel : ViewModel() {
    var count by mutableIntStateOf(0)
        private set
    fun increment() { count++ }
    fun asJson(): String = Json.encodeToString(Snapshot.serializer(), Snapshot(count))
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                val navController = rememberNavController()
                NavHost(navController, startDestination = "home") {
                    composable("home") { HomeScreen(onDone = { navController.navigate("done") }) }
                    composable("done") { Text("Done", modifier = Modifier.padding(32.dp)) }
                }
            }
        }
    }
}

@Composable
fun HomeScreen(onDone: () -> Unit, model: CounterViewModel = viewModel()) {
    Scaffold(floatingActionButton = {
        FloatingActionButton(onClick = model::increment) { Icon(Icons.Filled.Add, contentDescription = "Add") }
    }) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(Icons.Filled.Celebration, contentDescription = null)
            Text(stringResource(R.string.greeting), style = MaterialTheme.typography.headlineSmall)
            Text(model.asJson())
            Button(onClick = onDone) { Text("Finish") }
        }
    }
}
`,
    },
    {
      path: "app/src/main/res/values/strings.xml",
      content: `<resources>\n    <string name="greeting">Built by APK Builder</string>\n</resources>\n`,
    },
    {
      path: "app/src/main/assets/hello.txt",
      content: Buffer.from("hello from assets\n").toString("base64"),
      encoding: "base64",
    },
  ],
};

export const brokenApp = {
  name: "Broken App",
  applicationId: "com.apkbuilder.broken",
  files: [
    {
      path: "app/src/main/java/com/apkbuilder/broken/MainActivity.kt",
      content: `package com.apkbuilder.broken

import android.os.Bundle
import androidx.activity.ComponentActivity

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val total: Int = "not a number"
        missingFunction(total)
    }
}
`,
    },
  ],
};

// Mirrors icon attempts seen from Gemini: a PNG launcher icon next to the template's
// WebP icons, and vector XML without the xmlns:android declaration.
export const geminiIconApp = {
  name: "Icon Files App",
  applicationId: "com.apkbuilder.iconfiles",
  files: [
    {
      path: "app/src/main/java/com/apkbuilder/iconfiles/MainActivity.kt",
      content: `package com.apkbuilder.iconfiles

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.Text

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { Text("Icon test") }
    }
}
`,
    },
    {
      path: "app/src/main/res/mipmap-hdpi/ic_launcher.png",
      // 1x1 transparent PNG
      content: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      encoding: "base64",
    },
    {
      path: "app/src/main/res/drawable/ic_star.xml",
      content: `<vector android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FF000000" android:pathData="M12,2L15,9L22,9L16,14L18,21L12,17L6,21L8,14L2,9L9,9Z"/>
</vector>
`,
    },
  ],
};
