# Risk Dashboard

Веб-приложение для мониторинга торговых рисков и рыночных данных в реальном времени.

Проект разрабатывался в рамках хакатона Lite-Invest × СБЕР 21
**Участник:** Сулохин Арсений Андреевич

## Технологии

- **Frontend:** Angular 22 (Standalone Components, Signals)
- **Язык:** TypeScript, CSS
- **Десктоп:** Electron
- **Real-time:** Microsoft SignalR (WebSocket)
- **Визуализация:** HTML5 Canvas (кастомные рендереры)
- **API:** Cassandra REST API, MOEX ISS

## Возможности

- Авторизация пользователя с автоматическим обновлением токенов
- Мониторинг баланса и состояния счёта в реальном времени
- Отображение открытых позиций с расчётом P&L
- Стакан заявок с обновлением в реальном времени
- Свечные и тиковые графики с маркерами событий
- Рыночные данные в реальном времени через SignalR
- Лента новостей с привязкой к графику
- Моделирование маржинальных сценариев
- Анализ риска портфеля
- Статистика торговли (Win Rate, P&L, топ инструментов)

## Материалы проекта

**Демонстрационное видео:** [RiskDashboard.mp4](https://github.com/lite-invest-hackathon-2026/solo-alfo-legioner/releases/download/v1.0.0/RiskDashboard.mp4)

**Презентация проекта:** [Презентация](https://github.com/lite-invest-hackathon-2026/solo-alfo-legioner/releases/download/v1.0.0/Presentation.pptx)

## Скачать и запустить приложение

Готовая portable-версия приложения доступна в разделе [GitHub Releases](https://github.com/lite-invest-hackathon-2026/solo-alfo-legioner/releases).

### Инструкция по установке

1. Откройте страницу [Releases](https://github.com/lite-invest-hackathon-2026/solo-alfo-legioner/releases).
2. Скачайте файл `Risk-Dashboard-Portable.exe` из раздела Assets.
3. Запустите скачанный EXE-файл.
4. Дождитесь открытия приложения.

Запуск портативный, установка не требуется.

### Первое использование

1. Введите email и пароль от вашего аккаунта.
2. Подождите 1–2 минуты для загрузки данных.
3. После получения данных можно начинать работу.

**Примечание:** Если приложение не может загрузить новости с MOEX, убедитесь, что у вас установлен корневой TLS-сертификат Минцифры: **Russian Trusted Root CA**.

## Запуск проекта из исходного кода

### Требования

- Node.js 18+
- npm 9+

### Установка и запуск

```bash
git clone https://github.com/lite-invest-hackathon-2026/solo-alfo-legioner.git
cd solo-alfo-legioner
npm install
npm start
```

Приложение откроется по адресу `http://localhost:4200`.

### Сборка

```bash
# Сборка Angular
npm run build

# Сборка portable EXE
npm run build:desktop
```

Готовый исполняемый файл появится в папке `release`.

### Запуск десктопной версии из исходного кода

```bash
npm run desktop
```

## Используемые API

### REST API

| Метод | Эндпоинт | Назначение |
|---|---|---|
| POST | `/api/Authentication/login` | Авторизация, получение токенов |
| POST | `/api/Authentication/refresh` | Обновление токенов |
| GET | `/api/Authentication/test` | Проверка доступности сервера |
| GET | `/api/PersonalSpace/balance` | Баланс единого счёта |
| GET | `/api/PersonalSpace/OpenPositions` | Открытые позиции |
| GET | `/api/PersonalSpace/FinancialResult` | Финансовый результат |
| GET | `/api/TraderDiary/Trades/Grouped` | История завершённых сделок |
| GET | `/Security/{board}` | Инструменты по бирже |
| GET | `/Security/find/{board}/{name}` | Поиск инструментов |
| GET | `/Clusters/Candles/now` | Последние свечи |
| GET | `/Quotes/{securityId}/{scale}` | Стакан заявок |

**Параметр `board`:** 0 — акции, 1 — фьючерсы, 2 — валюта.

### Внешние источники

| Источник | Назначение |
|---|---|
| [MOEX ISS](https://iss.moex.com/iss/sitenews.json) | Новости Московской биржи |
| Cassandra REST API | Данные торгового счёта и инструментов |
| Cassandra SignalR | Рыночные данные в реальном времени |

## SignalR — данные в реальном времени

Приложение использует 8 SignalR-хабов:

| Хаб | Назначение | Основные события |
|---|---|---|
| `/hubs/finrez` | Финансовый результат, маржа и средства | `FinRez` |
| `/hubs/positions` | Открытые и закрытые позиции | `Positions`, `ClosePositions` |
| `/hubs/orderBook` | Стакан заявок | `OrderBook` |
| `/hubs/trade` | Собственные сделки | `MyTrade` |
| `/hubs/order` | Заявки пользователя | `Order`, `GroupOrders` |
| `/hubs/candles` | Обновление свечей | `Candles`, `Candle` |
| `/hubs/tick` | Лента обезличенных сделок | `Tick`, `ChangePrice` |
| `/hubs/news` | Лента событий терминала | `Feed` |

## Особенности подключения

- Подключение к хабам происходит после авторизации.
- Для части хабов передаются параметры `email`, `securityId`, `scale` или `tf`.
- Первое сообщение содержит полный снимок данных.
- Последующие сообщения передают только изменения (дельты).
- При потере соединения выполняется автоматическое переподключение с экспоненциальной задержкой: 1, 2, 4, 8 и 15 секунд.

## Архитектура приложения

### Структура проекта

```text
src/
├── app/
│   ├── components/       # Компоненты интерфейса
│   ├── models/
│   │   └── api.models.ts # TypeScript-интерфейсы
│   ├── services/
│   │   ├── auth.service.ts
│   │   ├── base-hub.service.ts
│   │   ├── market-data.service.ts
│   │   ├── news-ai.service.ts
│   │   └── news-filter.service.ts
│   ├── utils/
│   │   ├── base-chart-renderer.ts
│   │   ├── chart-renderer.ts
│   │   ├── tick-chart-renderer.ts
│   │   └── news-classifier.ts
│   ├── app.ts
│   ├── app.html
│   └── app.css
└── electron/             # Electron-обёртка
```

## Команда

**solo-alfo-legioner**
