"""實驗 D：線上判斷「乾了」（兩階段）與自動開始／結束的門檻依據。說明見 iot_server/docs/DRY-DETECTION.md。

    uv run python scripts/dry_detection.py
    uv run python scripts/dry_detection.py --expected   # 後端對照測試的標準答案（JSON）

「線上」= 每一分鐘只用那一刻以前的資料判斷，和正式環境一樣。對照的真值是 evaluate.truth 的 t_dry
（進度 ≥ 0.95 持續 10 分鐘，進度用整場資料算，只有收下以後才知道）。

D1 第 1 階段（有起始重量 W0）：已失水 ≥ 10 g，而且 30 分鐘失水速率 < 已失水量的 3%/h，連續 10 分鐘。
   對照：固定門檻「速率 < 2 g/h」（和 predictor 標註規則的走平條件相同）。
D2 電阻、電容與第 2 階段：
   電阻乾 = ≥ 8.4 MΩ（EKF 用的同一個門檻）連續 10 分鐘；
   電容穩定 = 第 1 階段之後，30 分鐘斜率 |.| ≤ 10% × max(|相對掛上時的下降量|, 2000) 每小時，連續 10 分鐘；
   第 2 階段 = 第 1 階段 且（電阻乾 或 電容穩定）。
D3 沒有起始重量：速率衰減法。目前失水速率 ≤ 觀察到的最大速率 × k，連續 10 分鐘；
   最大速率先取 30 分鐘中位數、不算開始監測後 60 分鐘（剛掛上會滴水），而且要 ≥ 3 g/h 才算在晾濕衣服。
   模擬「中途才開始監測」：從真實進度 0、0.25、0.5、0.75 那一刻才開始收資料，k = 0.10、0.15、0.20。
D4 自動開始／結束的門檻依據：掛上時的重量跳動、掛上後 10–40 分鐘的斜率、晾衣中單分鐘的跳動（碰觸、滴水、雜訊）。
   自動開始的偵測本身見 detect_sessions.py。

輸出：out/csv/dry_stages.csv（D1、D2）、dry_no_w0.csv（D3）、dry_steps.csv（D4）
"""
import json
import sys

import numpy as np
import pandas as pd

from clothes_predict.data import ADS_DRY_OHM, CSV_DIR, DATA_DIR, HX711_FAIL_BELOW, SESSIONS, load, load_session, obs_frame, to_grams
from clothes_predict.evaluate import truth

SMOOTH = 5            # 每分鐘讀值先取最近 5 筆中位數
WIN = 30              # 斜率視窗（分鐘）
HOLD = 10             # 條件要連續成立幾分鐘
MIN_H = 1.0           # 開始監測至少 1 小時才判斷
MIN_LOSS_G = 10.0     # D1：至少失水這麼多
REL_RATE = 0.03       # D1：速率 < 已失水量 × 3% 每小時
FIXED_RATE = 2.0      # D1 對照：速率 < 2 g/h
TOUCH_FLAT = 0.10     # D2：電容斜率 ≤ 下降量 × 10% 每小時
TOUCH_MIN_DROP = 2000
MIN_PEAK = 3.0        # D3：最大速率至少 3 g/h
SKIP_PEAK_MIN = 60    # D3：開始監測後 60 分鐘不算進最大速率
CUTS = [0.0, 0.25, 0.5, 0.75]
KS = [0.10, 0.15, 0.20]


def theil_sen(y):
    """每分鐘一筆的序列 → 每小時斜率（兩兩斜率的中位數，不怕離群值）。"""
    y = np.asarray(y, float)
    ok = ~np.isnan(y)
    x, y = np.arange(len(y))[ok] / 60, y[ok]
    if len(y) < 10:
        return np.nan
    i, j = np.triu_indices(len(y), 1)
    return float(np.median((y[j] - y[i]) / (x[j] - x[i])))


def rolling_slope(x):
    out = np.full(len(x), np.nan)
    for k in range(WIN, len(x)):
        out[k] = theil_sen(x[k - WIN:k])
    return out


def first_hold(cond, t):
    """cond 連續 HOLD 分鐘成立時，第 HOLD 分鐘的時間（這時才知道成立）；沒有就 nan。"""
    c = pd.Series(np.asarray(cond, float))
    held = np.flatnonzero((c.rolling(HOLD).sum() == HOLD).to_numpy())
    return float(t[held[0]]) if len(held) else np.nan


def smooth(x):
    return pd.Series(x).rolling(SMOOTH, min_periods=1).median().to_numpy()


def later(*ts):
    return np.nan if any(np.isnan(v) for v in ts) else max(ts)


def earlier(*ts):
    v = [x for x in ts if not np.isnan(x)]
    return min(v) if v else np.nan


def rnd(x, n=2):
    return None if x is None or np.isnan(x) else round(float(x), n)


def summary(name, d):
    d = pd.to_numeric(pd.Series(d), errors="coerce")
    print(f"  {name:28} 觸發 {d.notna().sum()}/{len(d)}，±1 h 內 {(d.abs() <= 1).sum()}，"
          f"提早 > 1 h {(d < -1).sum()}，|誤差| 中位數 {d.abs().median():.2f} h")


def detect(o):
    """一場（obs_frame）→ 各判斷第一次成立的時間（t_h，小時；沒成立是 nan）。
    後端 app/src/services/clothes/dryDetection.ts 要算出一樣的結果（app/tests/dryDetection.test.ts）。"""
    t = o["t_h"].to_numpy()
    after = t >= MIN_H
    w = smooth(o["w"].to_numpy())
    loss = np.median(w[3:8]) - w
    rate = -rolling_slope(w)
    st1 = first_hold(after & (loss >= MIN_LOSS_G) & (rate <= REL_RATE * loss), t)
    fixed = first_hold(after & (loss >= MIN_LOSS_G) & (rate <= FIXED_RATE), t)

    ohm = o["ohm"].to_numpy()
    lo0 = float(np.nanmedian(np.log10(np.clip(np.nan_to_num(ohm[3:13], posinf=1e9), 1, 1e9))))
    r_usable = lo0 < np.log10(ADS_DRY_OHM)          # 一開始就到門檻的話，這場電阻不能用
    r_dry = first_hold(after & (ohm >= ADS_DRY_OHM), t) if r_usable else np.nan

    touch = smooth(o["touch"].to_numpy())
    drop = np.nanmedian(touch[3:13]) - touch
    tslope = rolling_slope(touch)
    flat = np.abs(tslope) <= TOUCH_FLAT * np.maximum(np.abs(drop), TOUCH_MIN_DROP)
    t_flat = first_hold(after & (t >= st1) & flat, t) if not np.isnan(st1) else np.nan

    st2 = later(st1, earlier(r_dry, t_flat))
    return dict(stage1=st1, fixed=fixed, r_dry=r_dry, t_flat=t_flat, stage2=st2, r_usable=bool(r_usable),
                rate_all=rate)


def rate_decay(t_all, rate_all, i0, k):
    """沒有起始重量：從第 i0 分鐘才開始監測時，速率衰減法第一次成立的時間。"""
    t = t_all[i0:]
    rate = rate_all[i0:].copy()
    rate[:WIN] = np.nan                       # 開始監測後還沒有完整的 30 分鐘視窗
    ref = pd.Series(rate).rolling(30, min_periods=10).median().to_numpy().copy()   # pandas 3 回傳唯讀陣列
    ref[:SKIP_PEAK_MIN] = np.nan
    peak = np.fmax.accumulate(np.nan_to_num(ref, nan=0))
    observed = (t - t[0]) >= MIN_H
    return first_hold(observed & (peak >= MIN_PEAK) & (rate <= k * peak), t)


def stages():
    rows = []
    for s in SESSIONS:
        m = load_session(s)
        o = obs_frame(m)
        tr = truth(m, s)
        t, prog = o["t_h"].to_numpy(), tr["progress"]

        def p_at(th):
            return np.nan if np.isnan(th) else prog[min(np.searchsorted(t, th), len(t) - 1)]

        r = detect(o)
        st1, fixed, r_dry, t_flat, st2 = r["stage1"], r["fixed"], r["r_dry"], r["t_flat"], r["stage2"]
        by = "" if np.isnan(st2) else ("電阻" if r_dry == earlier(r_dry, t_flat) else "電容")
        d = lambda th: rnd(th - tr["t_dry"])  # noqa: E731
        rows.append(dict(
            session=s["id"], garment=s["garment"], loss_g=rnd(tr["loss"], 1), t_dry_h=rnd(tr["t_dry"]),
            stage1_dh=d(st1), stage1_p=rnd(p_at(st1)), fixed2gph_dh=d(fixed), fixed2gph_p=rnd(p_at(fixed)),
            ohm_dh=d(r_dry), ohm_p=rnd(p_at(r_dry)), touch_after1_dh=d(t_flat),
            stage2_dh=d(st2), stage2_by=by, stage2_minus_stage1_h=rnd(st2 - st1),
        ))
    df = pd.DataFrame(rows)
    df.to_csv(CSV_DIR / "dry_stages.csv", index=False)
    print("== D1、D2 兩階段（數字 = 觸發 − 真值 t_dry，小時；_p = 觸發時的真實進度）")
    print(df.to_string(index=False))
    summary("D1 第 1 階段（3% 相對門檻）", df["stage1_dh"])
    summary("D1 對照（固定 2 g/h）", df["fixed2gph_dh"])
    summary("D2 電阻 ≥ 8.4 MΩ（單獨）", df["ohm_dh"])
    summary("D2 第 2 階段", df["stage2_dh"])


def no_w0():
    rows = []
    for s in SESSIONS:
        m = load_session(s)
        o = obs_frame(m)
        tr = truth(m, s)
        t_all, prog = o["t_h"].to_numpy(), tr["progress"]
        rate_all = -rolling_slope(smooth(o["w"].to_numpy()))
        row = dict(session=s["id"], garment=s["garment"], t_dry_h=rnd(tr["t_dry"]))
        for cut in CUTS:
            i0 = int(np.argmax(prog >= cut)) if cut > 0 else 0
            for k in KS:
                th = rate_decay(t_all, rate_all, i0, k)
                row[f"cut{int(cut * 100)}_k{int(k * 100)}_dh"] = rnd(th - tr["t_dry"])
        rows.append(row)
    df = pd.DataFrame(rows)
    df.to_csv(CSV_DIR / "dry_no_w0.csv", index=False)
    print("\n== D3 沒有起始重量：速率衰減法（數字 = 觸發 − 真值 t_dry，小時）")
    print(df[["session", "garment", "t_dry_h"] + [f"cut{int(c * 100)}_k10_dh" for c in CUTS]].to_string(index=False))
    for cut in CUTS:
        for k in KS:
            summary(f"開始監測時進度 {cut:.2f}，k = {k:.2f}", df[f"cut{int(cut * 100)}_k{int(k * 100)}_dh"])


def steps():
    rows = []
    for s in SESSIONS:
        df = load(DATA_DIR / s["file"])
        df.loc[df["hx711_raw"] < HX711_FAIL_BELOW, "hx711_raw"] = np.nan
        w = to_grams(df["hx711_raw"].resample("1min").median().dropna())
        start, end = pd.Timestamp(s["start"]), pd.Timestamp(s["end"])
        before = w[start - pd.Timedelta(minutes=5):start - pd.Timedelta(minutes=1)]
        settled = w[start + pd.Timedelta(minutes=3):start + pd.Timedelta(minutes=8)]
        seg = w[start + pd.Timedelta(minutes=10):start + pd.Timedelta(minutes=40)]
        inside = w[start + pd.Timedelta(minutes=15):end - pd.Timedelta(minutes=5)]
        post = w[end + pd.Timedelta(minutes=3):end + pd.Timedelta(minutes=13)]
        jumps = inside.diff().abs()
        rows.append(dict(
            session=s["id"], garment=s["garment"],
            hang_jump_g=rnd(settled.median() - before.median(), 1) if len(before) else None,
            slope_10_40min_gph=rnd(theil_sen(seg.to_numpy()), 1),
            jump_p99_g=rnd(jumps.quantile(0.99), 1), jump_max_g=rnd(jumps.max(), 1),
            removal_jump_g=rnd(post.median() - w[:end].iloc[-10:].median(), 1) if len(post) >= 5 else None,
        ))
    df = pd.DataFrame(rows)
    df.to_csv(CSV_DIR / "dry_steps.csv", index=False)
    print("\n== D4 自動開始／結束的門檻依據（公克、g/h）")
    print(df.to_string(index=False))
    print("  hang_jump：掛上前 5 分鐘 → 掛上後 3–8 分鐘的中位數差（換衣服時可能是負的）；"
          "removal_jump：收下前 10 分鐘 → 收下後 3–13 分鐘（只有結束後還有資料的場次）")


def expected():
    """後端對照測試（app/tests/dryDetection.test.ts）的標準答案：各判斷成立在掛上後第幾分鐘（沒成立是 null）。"""
    out = {}
    for s in SESSIONS:
        o = obs_frame(load_session(s))
        r = detect(o)
        b = rate_decay(o["t_h"].to_numpy(), r["rate_all"], 0, KS[0])
        out[s["id"]] = {k: None if np.isnan(v) else round(v * 60) for k, v in
                        dict(stage1=r["stage1"], r_dry=r["r_dry"], t_flat=r["t_flat"], stage2=r["stage2"], no_w0=b).items()}
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    if sys.argv[1:] == ["--expected"]:
        expected()
        sys.exit()
    CSV_DIR.mkdir(parents=True, exist_ok=True)
    pd.set_option("display.width", 250)
    pd.set_option("display.max_columns", 40)
    stages()
    no_w0()
    steps()
