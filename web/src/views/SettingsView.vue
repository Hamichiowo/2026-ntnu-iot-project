<template>
  <div class="main-container">
    <div class="header-row">
      <h1 class="page-title">{{ devMode ? '系統設定與健康狀態' : '設定' }}</h1>
      <p v-if="devMode" class="page-desc">檢視 MQTT Broker、資料庫及中央服務連線資訊</p>
    </div>

    <div class="settings-grid">
      <!-- Developer mode: shows every page; off, only the home page and these settings -->
      <div class="card">
        <h3 class="section-title">開發者模式</h3>
        <label class="switch-row" for="dev-switch">
          <span>開啟開發者模式</span>
          <input id="dev-switch" v-model="devMode" class="switch" type="checkbox" role="switch" />
        </label>
        <p class="switch-note">
          {{ devMode
            ? '選單顯示所有頁面：總覽（可手動開始晾衣）、設備狀況、衣物管理、戶外天氣、空氣歷史，首頁也會顯示示範資料。'
            : '一般使用只需要首頁：掛上濕衣服就會自動開始記錄。手動開始晾衣、紀錄與圖表在開發者模式裡。' }}
        </p>
        <p class="switch-note muted">只存在這個瀏覽器。</p>
      </div>

      <div class="card"><h3 class="section-title">訓練候選照片</h3><p class="switch-note">查看自己提供的照片；管理員可審核。核准不會自動更新模型。</p><router-link to="/training-candidates" class="ui-btn">開啟候選資料庫</router-link></div>
      <SecurityPanel />
      <UserManagementPanel v-if="isAdministrator" />
      <!-- Demo data -->
      <div v-if="devMode" class="card">
        <h3 class="section-title">示範資料</h3>
        <label class="switch-row" for="demo-switch">
          <span>顯示示範資料</span>
          <input id="demo-switch" class="switch" type="checkbox" role="switch" :checked="demoEnabled" :disabled="saving"
            @change="toggleDemo($event.target as HTMLInputElement)" />
        </label>
        <p class="switch-note">
          {{ demoEnabled
            ? '目前一起顯示示範的衣夾-02～06、衣物、晾衣紀錄與降雨時間，並標上「示範」；戶外溫濕度來自氣象署，統計只算實際資料。'
            : '目前只顯示實際的衣夾、衣物與晾衣紀錄。示範資料仍保留在伺服器，重新開啟就會回來。' }}
        </p>
        <p v-if="demoError || settingsError" class="ui-note ui-note--error" role="alert">{{ demoError || settingsError }}</p>
        <p class="switch-note muted">這個開關、衣物與晾衣紀錄都存在伺服器，所有瀏覽器都一樣。示範資料以 is_demo 標記，第一次使用請執行 make seed 建立。</p>
      </div>

      <!-- Fixed CWA station -->
      <div class="card">
        <h3 class="section-title">氣象測站</h3>
        <p class="switch-note">
          {{ weatherStation
            ? `${weatherStation.station_name}（${weatherStation.station_id}）${weatherStation.county ?? ''}${weatherStation.town ?? ''}，${formatTime(weatherStation.since)} 起`
            : weatherLoaded ? '還沒設定氣象測站，戶外觀測不會存進資料庫。' : '讀取中…' }}
        </p>
        <p v-if="weatherError" class="ui-note ui-note--error" role="alert">{{ weatherError }}</p>
        <ul v-if="stationHistory.length > 1" class="station-history muted">
          <li v-for="s in [...stationHistory].reverse()" :key="s.since">{{ formatTime(s.since) }} 起 · {{ s.station_name }}（{{ s.station_id }}）</li>
        </ul>
        <div><button type="button" class="ui-btn" @click="stationDialog?.open()">{{ weatherStation ? '更改測站' : '設定測站' }}</button></div>
        <p class="switch-note muted">全站共用一個測站。換站後新的資料存新測站，之前的資料、CSV 和晾衣紀錄仍用當時的測站。</p>
        <StationDialog ref="stationDialog" :current="weatherStation" @changed="loadStationHistory" />
      </div>

      <template v-if="devMode">
      <!-- Health Card -->
      <div class="card">
        <h3 class="section-title">服務健康檢測</h3>
        <div class="service-list">
          <div class="service-item">
            <span>PostgreSQL 資料庫</span>
            <span :class="['badge', health.services?.database === 'connected' ? 'badge-online' : 'badge-offline']">
              {{ health.services?.database === 'connected' ? '已連線' : '中斷' }}
            </span>
          </div>
          <div class="service-item">
            <span>MQTT 遙測接收器 (Subscriber)</span>
            <span :class="['badge', health.services?.mqtt_subscriber === 'connected' ? 'badge-online' : 'badge-offline']">
              {{ health.services?.mqtt_subscriber === 'connected' ? '已連線' : '中斷' }}
            </span>
          </div>
          <div class="service-item">
            <span>MQTT 指令發布器 (Publisher)</span>
            <span :class="['badge', health.services?.mqtt_publisher === 'connected' ? 'badge-online' : 'badge-offline']">
              {{ health.services?.mqtt_publisher === 'connected' ? '已連線' : '中斷' }}
            </span>
          </div>
          <div class="service-item">
            <span>乾燥預測服務 (Predictor)</span>
            <span :class="['badge', predictorStatus?.online ? 'badge-online' : 'badge-offline']" :title="predictorTitle">{{ predictorText }}</span>
          </div>
        </div>
      </div>

      <!-- Server Info Card -->
      <div class="card">
        <h3 class="section-title">伺服器環境規格</h3>
        <div class="info-list">
          <div class="info-item">
            <span class="info-label">執行環境 (Runtime)</span>
            <span class="info-val font-mono">Bun / Docker Compose</span>
          </div>
          <div class="info-item">
            <span class="info-label">MQTT 通訊協定版本</span>
            <span class="info-val font-mono">MQTT v3.1.1 (Mosquitto 2.0)</span>
          </div>
          <div class="info-item">
            <span class="info-label">資料庫引擎</span>
            <span class="info-val font-mono">PostgreSQL 18 Alpine</span>
          </div>
          <div class="info-item">
            <span class="info-label">前端控制台架構</span>
            <span class="info-val font-mono">Vue 3 + Vite + Chart.js</span>
          </div>
        </div>
      </div>

      <!-- Server Stats Card -->
      <div class="card">
        <h3 class="section-title">資料量與運作統計</h3>
        <div class="info-list">
          <div class="info-item">
            <span class="info-label">註冊盒子總數</span>
            <span class="info-val font-mono">{{ stats.total_devices ?? 0 }} 台</span>
          </div>
          <div class="info-item">
            <span class="info-label">目前在線盒子</span>
            <span class="info-val font-mono text-success">{{ stats.online_devices ?? 0 }} 台</span>
          </div>
          <div class="info-item">
            <span class="info-label">資料庫感測時序筆數</span>
            <span class="info-val font-mono">{{ stats.total_records ?? 0 }} 筆</span>
          </div>
          <div class="info-item" v-if="stats.newest_record">
            <span class="info-label">最新資料時間</span>
            <span class="info-val font-mono">{{ new Date(stats.newest_record).toLocaleString() }}</span>
          </div>
        </div>
      </div>

      <!-- Drying prediction: the switch, and the predictor's models, retraining and errors -->
      <div class="card card--wide">
        <h3 class="section-title">乾燥預測</h3>
        <label class="switch-row" for="predict-switch">
          <span>依感測資料即時預測乾燥時間</span>
          <input id="predict-switch" class="switch" type="checkbox" role="switch" :checked="settings.prediction_enabled" :disabled="savingPredict"
            @change="togglePredict($event.target as HTMLInputElement)" />
        </label>
        <p class="switch-note">
          {{ settings.prediction_enabled
            ? '預測服務每分鐘依重量更新實體衣夾的預計乾燥時間與剩餘水分（有紀錄或量過乾重用 EKF，其他用模型估算）。預測服務沒有在執行時自動改用起始估計。'
            : '已關閉：全站只用起始估計（這件衣物過去的乾燥時間，第一次晾用材質預設值）。預測服務不再寫入預測，但仍會標註紀錄、訓練模型。' }}
        </p>
        <p v-if="predictError" class="ui-note ui-note--error" role="alert">{{ predictError }}</p>
        <p class="switch-note muted">預測服務是選用的 Docker 服務（make up-predict 啟動，docker compose stop predictor 停止）。說明見 docs/PREDICTION.md。</p>
        <PredictionSettings @status="predictorStatus = $event" />
      </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import SecurityPanel from '../components/auth/SecurityPanel.vue';
import UserManagementPanel from '../components/auth/UserManagementPanel.vue';
import { useAuth } from '../composables/useAuth';
const { isAdministrator } = useAuth();
import { computed, ref, onMounted } from 'vue';
import { useClothesMock } from '../composables/useClothesMock';
import { useSettings } from '../composables/useSettings';
import { settingsApi } from '../api/settings.api';
import StationDialog from '../components/weather/StationDialog.vue';
import PredictionSettings from '../components/settings/PredictionSettings.vue';
import type { PredictorStatus } from '../composables/usePrediction';
import { fetchStationHistory, useOutdoorWeather, type WeatherStation } from '../composables/useOutdoorWeather';
import { formatTime } from '../utils/format';
import { useDevMode } from '../composables/useDevMode';

const { demoEnabled, setDemoEnabled } = useClothesMock();
const { devMode } = useDevMode();
const { settings, settingsError, saveSettings } = useSettings();
// Shared with the prediction card (it follows /ws prediction_changed), shown in the health list too.
const predictorStatus = ref<PredictorStatus | null>(null);
const predictorText = computed(() => {
  const s = predictorStatus.value;
  if (!s) return '讀取中';
  if (!s.online) return s.updatedAt ? '中斷' : '未啟動';
  return Object.keys(s.errors).length ? '執行中（有錯誤）' : '執行中';
});
const predictorTitle = computed(() => predictorStatus.value?.online === false
  ? '選用服務：沒有它網站用起始估計。啟動：make up-predict' : undefined);
const savingPredict = ref(false);
const predictError = ref('');
async function togglePredict(input: HTMLInputElement) {
  const wanted = input.checked;
  savingPredict.value = true; predictError.value = '';
  try { await saveSettings({ prediction_enabled: wanted }); } catch (err) {
    predictError.value = (err as Error).message;
  } finally {
    savingPredict.value = false;
    input.checked = settings.prediction_enabled;
  }
}
const saving = ref(false);
const demoError = ref('');

const { station: weatherStation, loaded: weatherLoaded, error: weatherError } = useOutdoorWeather();
const stationDialog = ref<InstanceType<typeof StationDialog> | null>(null);
const stationHistory = ref<WeatherStation[]>([]);
async function loadStationHistory() {
  try { stationHistory.value = await fetchStationHistory(); } catch { stationHistory.value = []; }
}
onMounted(loadStationHistory);

// The switch only moves once the server has stored the setting.
async function toggleDemo(input: HTMLInputElement) {
  const wanted = input.checked;
  saving.value = true; demoError.value = '';
  try { await setDemoEnabled(wanted); } catch (err) {
    demoError.value = (err as Error).message;  // the server says what was not stored
  } finally {
    saving.value = false;
    input.checked = demoEnabled.value;
  }
}

const health = ref<any>({});
const stats = ref<any>({});

async function checkHealthAndStats() {
  try {
    const [healthData, statsData] = await Promise.all([settingsApi.health(), settingsApi.stats()]);
    health.value = healthData;
    if (statsData.stats) stats.value = statsData.stats;
  } catch (err) {
    console.error('Fetch health/stats failed:', err);
  }
}

onMounted(() => {
  checkHealthAndStats();
});
</script>

<style scoped>
.header-row {
  margin-bottom: 24px;
}

.page-title {
  font-size: 1.5rem;
  font-weight: 700;
}

.page-desc {
  font-size: 0.875rem;
  color: var(--color-body);
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  gap: 20px;
}

.card--wide { grid-column: 1 / -1; }

.section-title {
  font-size: 1rem;
  font-weight: 600;
  margin-bottom: 16px;
}

.service-list, .info-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.service-item, .info-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.875rem;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--color-hairline);
}

.info-label {
  color: var(--color-body);
}

.font-mono {
  font-family: var(--font-mono);
}

.switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  min-height: 44px;
  font-weight: 600;
  cursor: pointer;
}

.switch-note {
  margin-top: 8px;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--tx2);
}

.switch-note.muted { color: var(--mu); }

/* Native checkbox drawn as a switch; keyboard and screen readers keep working. */
.switch {
  appearance: none;
  flex: 0 0 auto;
  position: relative;
  width: 48px;
  height: 28px;
  margin: 0;
  border-radius: 14px;
  background: var(--bd2);
  cursor: pointer;
  transition: background 0.2s;
}

.switch::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--tx);
  transition: transform 0.2s;
}

.switch:checked { background: var(--ac); }
.switch:checked::after { transform: translateX(20px); background: var(--bg); }
.switch:focus-visible { outline: 2px solid var(--ac); outline-offset: 2px; }
.station-history { margin: 0 0 12px; padding-left: 1.2em; font-size: 0.875rem; }
</style>
