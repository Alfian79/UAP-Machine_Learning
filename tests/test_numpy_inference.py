import numpy as np
import pytest

from src.stock_risk.inference.numpy_models import load_numpy_models

tf = pytest.importorskip("tensorflow")


@pytest.mark.parametrize("kind", ["lstm", "gru"])
def test_numpy_inference_matches_keras(kind):
    with np.load("data/processed/stock_time_series.npz") as data:
        sample = data["X_test"][::100]
    keras_model = tf.keras.models.load_model(f"models/trained/{kind}_volatility.keras", compile=False)
    numpy_model = load_numpy_models("models/trained/inference_weights.npz")[kind]
    np.testing.assert_allclose(numpy_model.predict(sample), keras_model.predict(sample, verbose=0), atol=1e-4)
