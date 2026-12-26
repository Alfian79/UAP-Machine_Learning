import pytest

tf = pytest.importorskip("tensorflow")

from src.stock_risk.models.architectures import build_gru_model, build_lstm_model


@pytest.mark.parametrize("builder", [build_lstm_model, build_gru_model])
def test_model_architecture_output_shape_and_nonnegative_activation(builder):
    model = builder(window_size=30, n_features=14)
    assert model.input_shape == (None, 30, 14)
    assert model.output_shape == (None, 1)
    assert isinstance(model.loss, tf.keras.losses.Huber)
    assert model.layers[-1].activation.__name__ == "softplus"
