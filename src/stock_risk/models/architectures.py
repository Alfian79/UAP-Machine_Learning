"""Keras architectures for volatility forecasting."""
from __future__ import annotations

import tensorflow as tf


def build_lstm_model(window_size: int, n_features: int, learning_rate: float = 1e-3) -> tf.keras.Model:
    """Build an LSTM regressor for non-negative future volatility."""
    inputs = tf.keras.Input(shape=(window_size, n_features), name="price_history")
    x = tf.keras.layers.LSTM(64, name="lstm")(inputs)
    x = tf.keras.layers.Dropout(0.20, name="dropout")(x)
    x = tf.keras.layers.Dense(32, activation="relu", name="dense")(x)
    outputs = tf.keras.layers.Dense(1, activation="softplus", name="volatility")(x)
    model = tf.keras.Model(inputs, outputs, name="LSTM_Volatility_Forecaster")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=learning_rate),
        loss=tf.keras.losses.Huber(),
        metrics=[tf.keras.metrics.MeanAbsoluteError(name="mae")],
    )
    return model


def build_gru_model(window_size: int, n_features: int, learning_rate: float = 1e-3) -> tf.keras.Model:
    """Build a GRU regressor with capacity comparable to the LSTM baseline."""
    inputs = tf.keras.Input(shape=(window_size, n_features), name="price_history")
    x = tf.keras.layers.GRU(64, name="gru")(inputs)
    x = tf.keras.layers.Dropout(0.20, name="dropout")(x)
    x = tf.keras.layers.Dense(32, activation="relu", name="dense")(x)
    outputs = tf.keras.layers.Dense(1, activation="softplus", name="volatility")(x)
    model = tf.keras.Model(inputs, outputs, name="GRU_Volatility_Forecaster")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=learning_rate),
        loss=tf.keras.losses.Huber(),
        metrics=[tf.keras.metrics.MeanAbsoluteError(name="mae")],
    )
    return model
