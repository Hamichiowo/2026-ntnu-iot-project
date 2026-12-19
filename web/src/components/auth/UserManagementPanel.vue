<template>
  <section class="card accounts-card" aria-labelledby="accounts-title">
    <div class="panel-head">
      <div><p class="eyebrow">ACCESS CONTROL</p><h3 id="accounts-title">使用者與權限</h3></div>
      <button type="button" class="ui-btn" @click="showCreate = !showCreate">{{ showCreate ? '取消新增' : '新增帳號' }}</button>
    </div>

    <form v-if="showCreate" class="create-form" @submit.prevent="createAccount">
      <label>帳號<input v-model.trim="create.username" autocomplete="off" pattern="[A-Za-z0-9._-]{3,64}" required></label>
      <label>角色<select v-model="create.role"><option value="viewer">檢視者</option><option value="operator">操作員</option><option value="administrator">系統管理員</option></select></label>
      <label>初始密碼<input v-model="create.password" type="password" autocomplete="new-password" minlength="12" maxlength="1024" required></label>
      <button class="ui-btn ui-btn--primary" type="submit" :disabled="busy">建立帳號</button>
    </form>
    <p class="role-note">檢視者只能讀取；操作員可控制設備與修改系統資料；系統管理員可管理帳號與權限。</p>
    <p v-if="message" :class="['ui-note', failed ? 'ui-note--error' : 'ui-note--info']" role="status">{{ message }}</p>

    <div v-if="loading" class="empty">讀取帳號…</div>
    <div v-else class="users">
      <article v-for="account in users" :key="account.id" :class="['user-row', { disabled: account.disabled }]">
        <div class="identity">
          <b>{{ account.username }} <span v-if="account.id === currentUser?.id">目前帳號</span></b>
          <small>最近登入：{{ account.last_login_at ? formatTime(account.last_login_at) : '尚未登入' }}</small>
        </div>
        <label>角色
          <select v-model="account.role" :disabled="busy || account.id === currentUser?.id">
            <option value="viewer">檢視者</option><option value="operator">操作員</option><option value="administrator">系統管理員</option>
          </select>
        </label>
        <label class="disabled-toggle"><input v-model="account.disabled" type="checkbox" :disabled="busy || account.id === currentUser?.id">停用</label>
        <label>重設密碼<input v-model="account.password" type="password" autocomplete="new-password" placeholder="留空不變" minlength="12" maxlength="1024"></label>
        <div class="actions">
          <button type="button" class="ui-btn ui-btn--primary" :disabled="busy" @click="save(account)">儲存</button>
          <button type="button" class="ui-btn danger" :disabled="busy || account.id === currentUser?.id" @click="remove(account)">刪除</button>
        </div>
      </article>
      <p v-if="!users.length" class="empty">沒有使用者</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useAuth, type AuthUser } from '../../composables/useAuth';
import { apiRequest } from '../../api/client';
import { formatTime } from '../../utils/format';

type Role = AuthUser['role'];
interface ManagedUser extends AuthUser { disabled: boolean; created_at: string; updated_at: string; last_login_at: string | null; password?: string }
const { user: currentUser } = useAuth();
const users = ref<ManagedUser[]>([]);
const loading = ref(true);
const busy = ref(false);
const failed = ref(false);
const message = ref('');
const showCreate = ref(false);
const create = reactive<{ username: string; password: string; role: Role }>({ username: '', password: '', role: 'viewer' });

async function load() {
  loading.value = true;
  try { users.value = (await apiRequest<{ users: ManagedUser[] }>('/auth/users')).users.map((item: ManagedUser) => ({ ...item, password: '' })); }
  catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { loading.value = false; }
}
async function createAccount() {
  busy.value = true; message.value = ''; failed.value = false;
  try {
    await apiRequest('/auth/users', {
      method: 'POST', body: create,
    });
    create.username = ''; create.password = ''; create.role = 'viewer'; showCreate.value = false;
    message.value = '帳號已建立'; await load();
  } catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { busy.value = false; }
}
async function save(account: ManagedUser) {
  busy.value = true; message.value = ''; failed.value = false;
  try {
    await apiRequest(`/auth/users/${account.id}`, {
      method: 'PATCH',
      body: { role: account.role, disabled: account.disabled, password: account.password || undefined },
    });
    message.value = `${account.username} 已更新`; await load();
  } catch (error) { failed.value = true; message.value = (error as Error).message; await load(); }
  finally { busy.value = false; }
}
async function remove(account: ManagedUser) {
  if (!confirm(`確定刪除 ${account.username}？這會立即撤銷其所有 Session。`)) return;
  busy.value = true; message.value = ''; failed.value = false;
  try { await apiRequest(`/auth/users/${account.id}`, { method: 'DELETE' }); message.value = '帳號已刪除'; await load(); }
  catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { busy.value = false; }
}
onMounted(load);
</script>

<style scoped>
.accounts-card { grid-column: 1 / -1; }
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.panel-head h3, .eyebrow { margin: 0; }
.eyebrow { margin-bottom: 4px; color: var(--ac); font: 700 .7rem var(--font-mono); letter-spacing: .14em; }
.role-note, .empty { color: var(--mu); font-size: .8rem; line-height: 1.6; }
.create-form { display: grid; grid-template-columns: 1fr 180px 1fr auto; align-items: end; gap: 12px; margin: 20px 0; padding: 16px; border: 1px solid var(--bd); }
.users { display: grid; gap: 10px; margin-top: 16px; }
.user-row { display: grid; grid-template-columns: minmax(150px, 1.2fr) 160px 80px minmax(160px, 1fr) auto; align-items: end; gap: 12px; padding: 14px; border: 1px solid var(--bd); background: color-mix(in srgb, var(--sf) 82%, transparent); }
.user-row.disabled { opacity: .62; }
.identity { align-self: center; display: grid; gap: 4px; }
.identity span { margin-left: 6px; color: var(--ac); font-size: .68rem; }
.identity small { color: var(--mu); }
label { display: grid; gap: 6px; color: var(--tx2); font-size: .75rem; }
input, select { min-width: 0; padding: 9px 10px; border: 1px solid var(--bd2); background: var(--bg); color: var(--tx); }
.disabled-toggle { display: flex; align-items: center; gap: 7px; min-height: 38px; }
.actions { display: flex; gap: 7px; }
.danger { color: var(--err-tx); border-color: var(--err-bd); }
@media (max-width: 1050px) { .user-row { grid-template-columns: 1fr 1fr; } .identity, .actions { grid-column: 1 / -1; } .create-form { grid-template-columns: 1fr 1fr; } }
@media (max-width: 600px) { .create-form, .user-row { grid-template-columns: 1fr; } .identity, .actions { grid-column: auto; } }
</style>
