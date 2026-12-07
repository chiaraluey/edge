# EDGE

Seven quant models running live in the browser. No data feed, no server, no framework: every price, fill and Sharpe ratio is simulated or solved on the spot in vanilla JS + canvas.

| # | Module | Model |
|---|--------|-------|
| 01 | Order Book | Event-driven zero-intelligence LOB (Cont–Stoikov–Talreja) with informed flow; order-flow imbalance vs price impact (Cont–Kukanov–Stoikov) |
| 02 | Market Making | Avellaneda–Stoikov inventory-aware quotes vs a naive symmetric maker, P&L / inventory distributions, γ frontier |
| 03 | Optimal Execution | Almgren–Chriss schedules, efficient frontier, Monte Carlo implementation shortfall |
| 04 | Volatility Surface | Heston via Lewis Fourier integral, implied-vol inversion, 3D surface, Monte Carlo check |
| 05 | Pairs Trading | Kalman-filter hedge ratio vs rolling OLS, z-score trading, Sharpe-vs-δ sweep |
| 06 | Backtest Overfitting | Live strategy search on noise, Deflated Sharpe Ratio, PBO via CSCV |
| 07 | Hierarchical Risk Parity | Tree clustering + quasi-diagonalisation, HRP vs min-variance vs inverse-vol, Ledoit–Wolf |

Each module has live controls, a "What to notice" section and the full math.

## Run

Any static server works (ES modules need http, not `file://`):

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

## Tests

```sh
node tests/math.test.mjs
```

Checks Black–Scholes, implied vol, the Lewis integral against BS, the Heston characteristic function and Monte Carlo prices, expected-max-Sharpe vs simulation, matrix inversion and Ledoit–Wolf shrinkage.
