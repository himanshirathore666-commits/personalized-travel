import json
import os
import re
from datetime import date
from typing import Any, Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from groq import (
    APIConnectionError,
    APIError,
    AuthenticationError,
    Groq,
    RateLimitError,
)
from pydantic import BaseModel, Field, field_validator

from database import (
    DatabaseError,
    create_booking,
    get_all_bookings,
    get_all_itineraries,
    save_itinerary,
    supabase_client,
)

# Load environment variables from .env file
load_dotenv()

GROQ_MODEL = "llama-3.3-70b-versatile"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# Initialize Groq client if API key is available
groq_client: Groq | None = None
groq_init_error: str | None = None

try:
    if not GROQ_API_KEY:
        raise ValueError("GROQ_API_KEY is missing. Please set it in your .env file.")
    groq_client = Groq(api_key=GROQ_API_KEY)
except Exception as exc:
    groq_init_error = str(exc)

app = FastAPI(
    title="Personalized Travel Itinerary API",
    description="FastAPI backend powered by Groq (llama-3.3-70b-instant) and Supabase.",
    version="1.0.0",
)

# Configure CORS middleware to allow frontend requests
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TravelRequest(BaseModel):
    destination: str = Field(..., min_length=2, max_length=120, description="Travel destination")
    days: int = Field(default=3, ge=1, le=14, description="Number of trip days (1-14)")
    budget: str = Field(default="moderate", min_length=2, max_length=50, description="Budget level")
    travel_style: str = Field(default="cultural", min_length=2, max_length=60, description="Preferred travel style")
    preferences: str = Field(default="", max_length=1000, description="Additional traveler preferences")

    @field_validator("destination", "budget", "travel_style", "preferences", mode="before")
    @classmethod
    def clean_strings(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value).strip()


class BookingRequest(BaseModel):
    itinerary_id: Optional[str] = Field(default=None, description="Optional saved itinerary UUID")
    user_name: str = Field(..., min_length=2, max_length=120, description="Traveler full name")
    user_email: str = Field(..., min_length=5, max_length=160, description="Traveler email address")
    travel_date: date = Field(..., description="Trip start date (YYYY-MM-DD)")
    guests: int = Field(default=1, ge=1, le=20, description="Number of guests")
    status: Literal["pending", "confirmed", "cancelled"] = Field(
        default="pending", description="Booking status"
    )

    @field_validator("user_name", "user_email", mode="before")
    @classmethod
    def strip_text(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value).strip()

    @field_validator("user_email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        if not EMAIL_REGEX.match(value):
            raise ValueError("Please provide a valid email address.")
        return value


@app.get("/", tags=["Health"])
def health_check() -> dict[str, Any]:
    """Health-check endpoint verifying server, Groq, and Supabase configuration status."""
    return {
        "status": "ok",
        "message": "Travel Itinerary API is running.",
        "model": GROQ_MODEL,
        "groq_configured": groq_client is not None,
        "supabase_configured": supabase_client is not None,
    }


@app.post("/generate-itinerary", tags=["Itinerary"])
def generate_itinerary(request: TravelRequest) -> dict[str, Any]:
    """Generate a structured day-by-day travel itinerary via Groq and save it to Supabase."""
    try:
        if groq_client is None:
            raise ValueError(
                groq_init_error or "GROQ_API_KEY is missing. Please add it to your .env file."
            )

        system_prompt = (
            "You are an expert travel planner. Respond ONLY with a valid JSON object. "
            "Do not include markdown formatting or any text outside the JSON object."
        )

        user_prompt = (
            f"Create a clean, personalized {request.days}-day travel itinerary for {request.destination}.\n"
            f"- Budget: {request.budget}\n"
            f"- Travel Style: {request.travel_style}\n"
            f"- Special Preferences: {request.preferences or 'None specified; include iconic sights and local gems'}\n\n"
            "Return a JSON object with this exact structure:\n"
            "{\n"
            '  "title": "Trip title",\n'
            '  "summary": "Brief 2-sentence overview of the trip",\n'
            '  "estimated_total_cost": "Estimated total cost range in USD",\n'
            '  "days_plan": [\n'
            "    {\n"
            '      "day": 1,\n'
            '      "title": "Day theme/title",\n'
            '      "morning": "Detailed morning activity and neighborhood",\n'
            '      "afternoon": "Detailed afternoon activity and neighborhood",\n'
            '      "evening": "Detailed evening activity and neighborhood",\n'
            '      "local_food_spots": ["Spot 1 (dish/specialty)", "Spot 2 (dish/specialty)"],\n'
            '      "estimated_daily_cost": "Estimated cost for this day in USD",\n'
            '      "tips": "One practical local tip for the day"\n'
            "    }\n"
            "  ]\n"
            "}\n"
            f"Ensure days_plan contains exactly {request.days} day objects."
        )

        chat_completion = groq_client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.7,
            max_tokens=4096,
            response_format={"type": "json_object"},
        )

        raw_content = chat_completion.choices[0].message.content
        if not raw_content:
            raise ValueError("Groq returned an empty response.")

        itinerary_json = json.loads(raw_content)

        # Save generated itinerary to Supabase
        saved_id: Optional[str] = None
        saved = False
        db_warning: Optional[str] = None
        try:
            saved_record = save_itinerary(
                destination=request.destination,
                days=request.days,
                budget=request.budget,
                travel_style=request.travel_style,
                itinerary_data=itinerary_json,
            )
            saved_id = saved_record.get("id")
            saved = True
        except DatabaseError as db_err:
            db_warning = db_err.message

        return {
            "id": saved_id,
            "destination": request.destination,
            "days": request.days,
            "budget": request.budget,
            "travel_style": request.travel_style,
            "preferences": request.preferences,
            "model": GROQ_MODEL,
            "saved": saved,
            "db_warning": db_warning,
            "itinerary": itinerary_json,
        }

    except ValueError as val_err:
        raise HTTPException(status_code=500, detail=str(val_err)) from val_err
    except AuthenticationError as auth_err:
        raise HTTPException(
            status_code=401,
            detail=f"Groq authentication failed. Check your GROQ_API_KEY: {auth_err}",
        ) from auth_err
    except RateLimitError as rate_err:
        raise HTTPException(
            status_code=429,
            detail=f"Groq rate limit exceeded. Please try again shortly: {rate_err}",
        ) from rate_err
    except APIConnectionError as conn_err:
        raise HTTPException(
            status_code=503,
            detail=f"Could not connect to Groq API: {conn_err}",
        ) from conn_err
    except APIError as api_err:
        raise HTTPException(
            status_code=502,
            detail=f"Groq API returned an error: {api_err}",
        ) from api_err
    except json.JSONDecodeError as json_err:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to parse structured JSON itinerary from Groq: {json_err}",
        ) from json_err
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unexpected error generating itinerary: {exc}",
        ) from exc


@app.get("/itineraries", tags=["Itinerary"])
def list_itineraries() -> list[dict[str, Any]]:
    """Fetch all saved itineraries from Supabase."""
    try:
        return get_all_itineraries()
    except DatabaseError as db_err:
        raise HTTPException(status_code=db_err.status_code, detail=db_err.message) from db_err


@app.post("/book", status_code=201, tags=["Bookings"])
def book_trip(booking: BookingRequest) -> dict[str, Any]:
    """Create a new booking request in Supabase."""
    try:
        created = create_booking(
            itinerary_id=booking.itinerary_id,
            user_name=booking.user_name,
            user_email=booking.user_email,
            travel_date=booking.travel_date.isoformat(),
            guests=booking.guests,
            status=booking.status,
        )
        return {
            "message": "Booking created successfully.",
            "booking": created,
        }
    except DatabaseError as db_err:
        raise HTTPException(status_code=db_err.status_code, detail=db_err.message) from db_err


@app.get("/bookings", tags=["Bookings"])
def list_bookings() -> list[dict[str, Any]]:
    """Fetch all bookings from Supabase."""
    try:
        return get_all_bookings()
    except DatabaseError as db_err:
        raise HTTPException(status_code=db_err.status_code, detail=db_err.message) from db_err
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # ya apna frontend URL/port daal sakti ho
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
@app.get("/health")
def health_check():
    return {"status": "ok", "message": "Backend is running"}


@app.post("/generate-itinerary")
def create_itinerary(request: TravelRequest):
    # Agar tumhara generate_itinerary(request) function already hai, toh use call karo
    # Warna yahan Groq client se itinerary generate karke return karo:
    if not groq_client:
        raise HTTPException(
            status_code=500,
            detail=groq_init_error or "Groq client not initialized",
        )

    prompt = (
        f"Create a personalized travel itinerary for {request.destination}. "
        f"Budget: {request.budget}, Travel style: {request.travel_style}, "
        f"Preferences: {request.preferences}."
    )

    completion = groq_client.chat.completions.create(
        model=GROQ_MODEL,
        messages=[{"role": "user", "content": prompt}],
    )

    itinerary_text = completion.choices[0].message.content
    return {
        "destination": request.destination,
        "itinerary": itinerary_text,
    }
GROQ_MODEL = "openai/gpt-oss-20b"


@app.get("/health")
def health_check():
    return {"status": "ok", "message": "Backend is running"}


@app.post("/generate-itinerary")
def create_itinerary(request: TravelRequest):
    if not groq_client:
        raise HTTPException(
            status_code=500,
            detail=groq_init_error or "Groq client not initialized",
        )

    try:
        prompt = (
            f"Create a personalized travel itinerary for {request.destination}. "
            f"Budget: {request.budget}, Travel style: {request.travel_style}, "
            f"Preferences: {request.preferences}."
        )

        completion = groq_client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[{"role": "user", "content": prompt}],
        )

        itinerary_text = completion.choices[0].message.content
        return {
            "destination": request.destination,
            "itinerary": itinerary_text,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        bookings_db = []


@app.post("/bookings")
def create_booking(booking: dict):
    bookings_db.append(booking)
    return {
        "status": "confirmed",
        "message": "Booking submitted successfully",
        "booking": booking,
    }

bookings_db = []


@app.post("/bookings")
def create_booking(booking: dict):
    bookings_db.append(booking)
    return {
        "status": "confirmed",
        "message": "Booking submitted successfully",
        "booking": booking,
    }

bookings_db = []
@app.get("/bookings")
def get_bookings():
    return {"bookings": bookings_db}
bookings_db: list[dict] = []


@app.get("/bookings")
def get_bookings():
    return bookings_db


@app.post("/bookings")
def create_booking(booking: dict):
    record = {
        "id": len(bookings_db) + 1,
        "status": booking.get("status") or "Pending",
        **booking,
    }
    bookings_db.append(record)
    return record
    itineraries_db: list[dict] = []


@app.get("/itineraries")
def get_itineraries():
    return itineraries_db


@app.post("/itineraries")
def save_itinerary(itinerary: dict):
    record = {
        "id": len(itineraries_db) + 1,
        **itinerary,
    }
    itineraries_db.append(record)
    return record
    itineraries_db: list[dict] = []
    itineraries_db: list[dict] = []
    bookings_db: list[dict] = []
itineraries_db: list[dict] = []


