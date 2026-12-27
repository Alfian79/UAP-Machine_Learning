import pandas as pd
import numpy as np
from pathlib import Path

# ============================================================
# AUDIT VOLATILITY REGIME: BULANAN DAN PER TICKER
# Tidak melatih ulang model dan tidak mengubah dataset.
# ============================================================

source = Path("reports/test_predictions.csv")
output_dir = Path("reports")
output_dir.mkdir(exist_ok=True)

df = pd.read_csv(source)
df["date"] = pd.to_datetime(df["date"])
df["month"] = df["date"].dt.to_period("M").astype(str)

# Residual = prediksi - aktual
df["lstm_residual"] = df["lstm_prediction"] - df["actual_volatility"]
df["gru_residual"] = df["gru_prediction"] - df["actual_volatility"]

# Ambang kelas dari data training, tidak dihitung ulang dari test
LOW_UPPER = 0.2415566841761271
MEDIUM_UPPER = 0.41610334316889436

df["actual_high"] = df["actual_volatility"] > MEDIUM_UPPER
df["lstm_high"] = df["lstm_prediction"] > MEDIUM_UPPER
df["gru_high"] = df["gru_prediction"] > MEDIUM_UPPER

# ------------------------------------------------------------
# 1. RINGKASAN VOLATILITAS BULANAN
# ------------------------------------------------------------

monthly = df.groupby("month").agg(
    samples=("actual_volatility", "size"),
    actual_mean=("actual_volatility", "mean"),
    actual_median=("actual_volatility", "median"),
    actual_std=("actual_volatility", "std"),
    actual_p90=("actual_volatility", lambda x: x.quantile(0.90)),
    actual_p95=("actual_volatility", lambda x: x.quantile(0.95)),
    actual_max=("actual_volatility", "max"),
    actual_high_share=("actual_high", "mean"),
    lstm_mean=("lstm_prediction", "mean"),
    gru_mean=("gru_prediction", "mean"),
    lstm_mae=("lstm_absolute_error", "mean"),
    gru_mae=("gru_absolute_error", "mean"),
    lstm_residual=("lstm_residual", "mean"),
    gru_residual=("gru_residual", "mean"),
    lstm_underpredict_share=("lstm_residual", lambda x: (x < 0).mean()),
    gru_underpredict_share=("gru_residual", lambda x: (x < 0).mean()),
    lstm_high_prediction_share=("lstm_high", "mean"),
    gru_high_prediction_share=("gru_high", "mean"),
).reset_index()

monthly.to_csv(
    output_dir / "monthly_volatility_regime_audit.csv",
    index=False
)

# ------------------------------------------------------------
# 2. PERBANDINGAN OKTOBER DAN SEPTEMBER PER TICKER
# ------------------------------------------------------------

ticker_month = df.groupby(["ticker", "month"]).agg(
    samples=("actual_volatility", "size"),
    actual_mean=("actual_volatility", "mean"),
    actual_p90=("actual_volatility", lambda x: x.quantile(0.90)),
    lstm_mean=("lstm_prediction", "mean"),
    gru_mean=("gru_prediction", "mean"),
    lstm_mae=("lstm_absolute_error", "mean"),
    gru_mae=("gru_absolute_error", "mean"),
    lstm_residual=("lstm_residual", "mean"),
    gru_residual=("gru_residual", "mean"),
).reset_index()

sep = ticker_month[ticker_month["month"] == "2026-09"].copy()
octo = ticker_month[ticker_month["month"] == "2026-10"].copy()

comparison = sep.merge(
    octo,
    on="ticker",
    suffixes=("_sep", "_oct")
)

comparison["actual_change"] = (
    comparison["actual_mean_oct"] - comparison["actual_mean_sep"]
)
comparison["actual_change_pct"] = (
    comparison["actual_change"] /
    comparison["actual_mean_sep"].replace(0, np.nan)
) * 100

comparison["lstm_mae_change"] = (
    comparison["lstm_mae_oct"] - comparison["lstm_mae_sep"]
)
comparison["gru_mae_change"] = (
    comparison["gru_mae_oct"] - comparison["gru_mae_sep"]
)

comparison["actual_volatility_increased"] = (
    comparison["actual_change"] > 0
)

comparison.to_csv(
    output_dir / "october_vs_september_ticker_audit.csv",
    index=False
)

# ------------------------------------------------------------
# 3. CETAK HASIL UTAMA
# ------------------------------------------------------------

print("\n" + "=" * 72)
print("AUDIT VOLATILITAS BULANAN")
print("=" * 72)

print(monthly.round(4).to_string(index=False))

print("\n" + "=" * 72)
print("PERBANDINGAN OKTOBER 2026 VS SEPTEMBER 2026")
print("=" * 72)

if not comparison.empty:
    increased = int(comparison["actual_volatility_increased"].sum())
    total = len(comparison)

    print(f"Ticker yang tersedia di kedua bulan: {total}")
    print(f"Ticker dengan kenaikan volatilitas: {increased}")
    print(f"Persentase ticker yang meningkat: {increased / total * 100:.2f}%")

    print("\n10 ticker dengan kenaikan volatilitas terbesar:")
    print(
        comparison.sort_values("actual_change", ascending=False)[
            ["ticker", "actual_mean_sep", "actual_mean_oct",
             "actual_change_pct", "lstm_mae_change", "gru_mae_change"]
        ].head(10).round(4).to_string(index=False)
    )

    print("\n10 ticker dengan penurunan volatilitas terbesar:")
    print(
        comparison.sort_values("actual_change")[
            ["ticker", "actual_mean_sep", "actual_mean_oct",
             "actual_change_pct", "lstm_mae_change", "gru_mae_change"]
        ].head(10).round(4).to_string(index=False)
    )
else:
    print("Data September atau Oktober tidak ditemukan.")

print("\n" + "=" * 72)
print("BULAN DENGAN RATA-RATA VOLATILITAS TERTINGGI")
print("=" * 72)

print(
    monthly.sort_values("actual_mean", ascending=False)[
        ["month", "samples", "actual_mean", "actual_p90",
         "actual_high_share", "lstm_mae", "gru_mae"]
    ].head(5).round(4).to_string(index=False)
)

print("\nAudit selesai.")
print("File:")
print("- reports/monthly_volatility_regime_audit.csv")
print("- reports/october_vs_september_ticker_audit.csv")
