# VoyageAI — Personalized Travel Itinerary & Booking Platform

A full-stack travel itinerary planner and booking manager built with **FastAPI**, **Groq (`llama-3.3-70b-versatile`)**, **Supabase**, and a responsive **HTML / CSS / JavaScript** frontend.

## Project Structure

```text
personalized-travel/
├── backend/
│   ├── main.py                  # FastAPI app, routes, CORS, static frontend serving
│   ├── config.py                # Environment variable & settings loader
│   ├── models.py                # Pydantic schemas for validation
│   ├── requirements.txt         # Python dependencies
│   ├── supabase_schema.sql      # SQL script to create Supabase tables & policies
│   ├── .env.example             # Sample environment configuration
│   └── services/
│       ├── groq_service.py      # Groq llama-3.3-70b-versatile itinerary generation
│       └── supabase_service.py  # Supabase CRUD operations for itineraries & bookings
└── frontend/
    ├── index.html               # Single-page responsive UI
    ├── styles.css               # Modern travel-concierge styling
    └── app.js                   # Fetch API client, state management & UI interactions
```

## Setup & Run Instructions

### 1. Create and Activate a Virtual Environment

Navigate to the `backend` folder:

```bash
cd backend
```

**Windows (PowerShell):**
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
```

**macOS / Linux:**
```bash
python3 -m venv venv
source venv/bin/activate
```

### 2. Install Dependencies

```bash
pip install fastapi uvicorn groq supabase python-dotenv pydantic
```
*(Or `pip install -r requirements.txt`.)*

### 3. Configure Environment Variables (`.env`)

Copy `backend/.env.example` to `backend/.env` and fill in your credentials:

```env
GROQ_API_KEY=your_groq_api_key_here
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_KEY=your_supabase_anon_or_service_key_here
```

### 4. Set Up Supabase Tables

Open your Supabase project's **SQL Editor**, paste the contents of `backend/supabase_schema.sql`, and run it to create the `itineraries` and `bookings` tables.

### 5. Run the Server

From the `backend/` directory (with the virtual environment activated):

```bash
python -m uvicorn main:app --reload
```

- **Web App**: Open `http://127.0.0.1:8000` in your browser.
- **API Docs (Swagger UI)**: Open `http://127.0.0.1:8000/docs`.
- You can also serve `frontend/index.html` separately (e.g., via VS Code Live Server on port `5500`); CORS is pre-configured and the frontend automatically targets `http://127.0.0.1:8000`.

## API Endpoints

- `GET /health` — Service and configuration status
- `POST /generate-itinerary` — Generate a structured day-by-day itinerary using Groq (`llama-3.3-70b-versatile`) and save to Supabase
- `GET /itineraries`, `POST /itineraries`, `GET /itineraries/{id}`, `PATCH /itineraries/{id}`, `DELETE /itineraries/{id}` — Itineraries CRUD
- `GET /bookings`, `POST /bookings`, `GET /bookings/{id}`, `PATCH /bookings/{id}`, `DELETE /bookings/{id}` — Bookings CRUD
