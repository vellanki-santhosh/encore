import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  Compass,
  MapPin,
  Search,
  ShieldCheck,
  Sparkles,
  Ticket,
  UserRound,
  X,
} from "lucide-react";
import {
  apiRequest,
  clearSession,
  readSession,
  saveSession,
  type Booking,
  type Event,
  type User,
} from "./api";

type View = "events" | "bookings" | "admin";
type AuthResponse = { token: string; user: User };
type EventForm = {
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: string;
  price: string;
  seatsAvailable: string;
};

const emptyEvent: EventForm = {
  eventCode: "",
  name: "",
  venue: "",
  category: "concert",
  startsAt: "",
  price: "25",
  seatsAvailable: "80",
};

const categoryStyles: Record<string, string> = {
  concert: "event-art--concert",
  conference: "event-art--conference",
  sports: "event-art--sports",
  theatre: "event-art--theatre",
};
const initialClock = Date.now();

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function toLocalInput(value: string) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function App() {
  const [session, setSession] = useState(readSession);
  const [view, setView] = useState<View>("events");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [events, setEvents] = useState<Event[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [search, setSearch] = useState({
    name: "",
    venue: "",
    category: "",
    from: "",
    to: "",
    minPrice: "",
    maxPrice: "",
  });
  const [eventForm, setEventForm] = useState<EventForm>(emptyEvent);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [ticketCounts, setTicketCounts] = useState<Record<string, number>>({});
  const [now, setNow] = useState(initialClock);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const fetchEvents = useCallback(async () => {
    const query = new URLSearchParams();
    Object.entries(search).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    const route = query.size ? `/events/search?${query.toString()}` : "/events";
    return apiRequest<Event[]>(route);
  }, [search]);

  const fetchBookings = useCallback(() => apiRequest<Booking[]>("/bookings/me"), []);

  const refreshData = useCallback(async () => {
    if (!session) return;
    try {
      const [nextEvents, nextBookings] = await Promise.all([fetchEvents(), fetchBookings()]);
      setEvents(nextEvents);
      setBookings(nextBookings);
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not refresh data");
    }
  }, [fetchBookings, fetchEvents, session]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    void fetchEvents()
      .then((nextEvents) => {
        if (active) {
          setEvents(nextEvents);
          setError("");
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "Could not load events");
        }
      });
    return () => {
      active = false;
    };
  }, [fetchEvents, session]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    void fetchBookings()
      .then((nextBookings) => {
        if (active) {
          setBookings(nextBookings);
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "Could not load bookings");
        }
      });
    return () => {
      active = false;
    };
  }, [fetchBookings, session]);

  useEffect(() => {
    const onKeyDown = (keyboardEvent: KeyboardEvent) => {
      if ((keyboardEvent.metaKey || keyboardEvent.ctrlKey) && keyboardEvent.key.toLowerCase() === "k") {
        if (session && view === "events") {
          keyboardEvent.preventDefault();
          searchInputRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, view]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const upcomingCount = useMemo(
    () => events.filter((event) => new Date(event.startsAt).getTime() > now).length,
    [events, now],
  );

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setBusy("auth");
    setError("");
    try {
      const payload = {
        email: String(formData.get("email")),
        password: String(formData.get("password")),
        ...(authMode === "register" ? { name: String(formData.get("name")) } : {}),
      };
      const response = await apiRequest<AuthResponse>(
        `/auth/${authMode === "register" ? "register" : "login"}`,
        { method: "POST", body: JSON.stringify(payload) },
      );
      saveSession(response.token, response.user);
      setSession(response);
      setNotice(`Welcome${response.user.name ? `, ${response.user.name}` : ""}.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Authentication failed");
    } finally {
      setBusy(null);
    }
  }

  function signOut() {
    clearSession();
    setSession(null);
    setEvents([]);
    setBookings([]);
    setView("events");
    setNotice("");
    setError("");
  }

  async function bookEvent(event: Event) {
    const rawTickets = ticketCounts[event.id] ?? 1;
    const tickets = Math.min(event.seatsAvailable, Math.max(1, rawTickets));
    setBusy(event.id);
    setError("");
    try {
      await apiRequest(`/events/${event.id}/book`, {
        method: "POST",
        body: JSON.stringify({ tickets }),
      });
      setNotice(`Your ${tickets} ${tickets === 1 ? "ticket is" : "tickets are"} confirmed.`);
      await refreshData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not book tickets");
    } finally {
      setBusy(null);
    }
  }

  async function cancelBooking(booking: Booking) {
    setBusy(booking.id);
    setError("");
    try {
      await apiRequest(`/bookings/${booking.id}/cancel`, { method: "POST" });
      setNotice("Booking cancelled. Your seats are back on sale.");
      await refreshData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not cancel booking");
    } finally {
      setBusy(null);
    }
  }

  async function saveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("event-form");
    setError("");
    try {
      const payload = {
        ...eventForm,
        startsAt: new Date(eventForm.startsAt).toISOString(),
        price: Number(eventForm.price),
        seatsAvailable: Number(eventForm.seatsAvailable),
      };
      await apiRequest(editingId ? `/events/${editingId}` : "/events", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      setNotice(editingId ? "Event details updated." : "Event created.");
      setEventForm(emptyEvent);
      setEditingId(null);
      await refreshData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save event");
    } finally {
      setBusy(null);
    }
  }

  async function deleteEvent(event: Event) {
    if (!window.confirm(`Delete “${event.name}”? This cannot be undone.`)) return;
    setBusy(event.id);
    setError("");
    try {
      await apiRequest(`/events/${event.id}`, { method: "DELETE" });
      setNotice("Event deleted.");
      await refreshData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not delete event");
    } finally {
      setBusy(null);
    }
  }

  async function addSeats(event: Event) {
    const raw = window.prompt(`How many seats would you like to add to ${event.name}?`, "20");
    if (raw === null) return;
    const seats = Number(raw);
    if (!Number.isInteger(seats) || seats < 1) {
      setError("Enter a whole number of at least one seat.");
      return;
    }
    setBusy(event.id);
    setError("");
    try {
      await apiRequest(`/events/${event.id}/add-seats`, {
        method: "POST",
        body: JSON.stringify({ seats }),
      });
      setNotice(`${seats} seats added.`);
      await refreshData();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not add seats");
    } finally {
      setBusy(null);
    }
  }

  function startEditing(event: Event) {
    setEditingId(event.id);
    setEventForm({
      eventCode: event.eventCode,
      name: event.name,
      venue: event.venue,
      category: event.category,
      startsAt: toLocalInput(event.startsAt),
      price: String(event.price),
      seatsAvailable: String(event.seatsAvailable),
    });
    setView("admin");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function changeSearch(key: keyof typeof search, value: string) {
    setSearch((current) => ({ ...current, [key]: value }));
  }

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-visual">
          <div className="auth-brand"><span className="brand-mark"><Ticket size={19} /></span> encore<span>.</span></div>
          <div className="auth-copy">
            <span className="eyebrow eyebrow-light"><Sparkles size={14} /> YOUR NEXT GREAT NIGHT</span>
            <h1>Make room<br />for <em>memories.</em></h1>
            <p>Find the moments worth showing up for. Your city is full of them.</p>
            <div className="auth-stats"><strong>01<span>/</span> discover</strong><strong>02<span>/</span> book</strong><strong>03<span>/</span> go live</strong></div>
          </div>
          <div className="auth-art-note"><span className="art-dot" /> Curated nights, unforgettable stories</div>
        </div>
        <section className="auth-panel">
          <div className="auth-panel-top"><span>Already have an account?</span><button className="text-button" onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}>{authMode === "login" ? "Create account" : "Sign in"} <ArrowRight size={14} /></button></div>
          <div className="auth-form-wrap">
            <span className="eyebrow">WELCOME TO ENCORE</span>
            <h2>{authMode === "login" ? "Good to see you." : "Your story starts here."}</h2>
            <p className="muted">{authMode === "login" ? "Sign in to find your next live experience." : "Create an account to book the experiences you love."}</p>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <form className="stack-form" onSubmit={handleAuth}>
              {authMode === "register" && <label>Your name<input name="name" autoComplete="name" placeholder="Alex Morgan" minLength={2} required /></label>}
              <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
              <label>Password<input name="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} placeholder="At least 8 characters" minLength={8} required /></label>
              <button className="button button-dark button-wide" disabled={busy === "auth"}>{busy === "auth" ? "One moment…" : authMode === "login" ? "Sign in" : "Create account"} <ArrowRight size={16} /></button>
            </form>
            <p className="auth-terms">By continuing, you agree to our Terms of Service and Privacy Policy.</p>
          </div>
          <div className="auth-foot"><ShieldCheck size={16} /> Your account and bookings stay secure.</div>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={() => setView("events")}><span className="brand-mark"><Ticket size={18} /></span> encore<span>.</span></a>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={view === "events" ? "nav-link active" : "nav-link"} onClick={() => setView("events")}><Compass size={16} /> Discover</button>
          <button className={view === "bookings" ? "nav-link active" : "nav-link"} onClick={() => setView("bookings")}><Ticket size={16} /> My bookings <span className="nav-count">{bookings.filter((booking) => booking.status === "confirmed").length}</span></button>
          {session.user.role === "admin" && <button className={view === "admin" ? "nav-link active" : "nav-link"} onClick={() => setView("admin")}><ShieldCheck size={16} /> Manage</button>}
        </nav>
        <div className="user-area"><span className="user-avatar"><UserRound size={16} /></span><span className="user-name">{session.user.name}</span><button className="sign-out" onClick={signOut}>Sign out</button></div>
      </header>

      <main>
        {notice && <div className="toast" role="status"><Check size={16} /> {notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={15} /></button></div>}
        {error && <div className="alert alert-error app-alert" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss"><X size={15} /></button></div>}

        {view === "events" && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <span className="eyebrow eyebrow-light"><span className="live-dot" /> THE CITY IS CALLING</span>
                <h1>Find your<br />next <em>feeling.</em></h1>
                <p>From front-row energy to stories that stay with you. Find the live moments you’ll talk about tomorrow.</p>
                <button className="button button-light" onClick={() => document.getElementById("event-list")?.scrollIntoView({ behavior: "smooth" })}>Explore events <ArrowDownRight size={17} /></button>
                <div className="hero-meta"><span><span className="mini-line" /> A LITTLE MORE LIVE</span><span>SCROLL TO EXPLORE ↓</span></div>
              </div>
              <div className="hero-side">
                <div className="hero-ring hero-ring-one" /><div className="hero-ring hero-ring-two" />
                <div className="hero-sticker"><Sparkles size={18} /><span>LIVE<br />IS BETTER</span></div>
                <div className="hero-caption"><span className="caption-line" /> FIND YOUR PEOPLE. FIND YOUR PLACE.</div>
                <div className="hero-index">01 <span>—</span> 04</div>
              </div>
              <div className="hero-bottom">
                <div className="hero-fact"><span className="fact-number">{String(upcomingCount).padStart(2, "0")}</span><span>LIVE EVENTS<br />COMING UP</span></div>
                <div className="hero-scroll"><span className="scroll-rule" /> FIND YOUR NEXT NIGHT OUT</div>
                <div className="hero-fact hero-fact-right"><span className="fact-number">YOUR</span><span>FRONT ROW<br />STARTS HERE</span></div>
              </div>
            </section>

            <section id="event-list" className="events-section">
              <div className="section-heading">
                <div><span className="eyebrow">PICK YOUR NEXT EXPERIENCE</span><h2>Good things <em>are happening.</em></h2></div>
                <p>Curated for the curious.<br />Made for the memory-makers.</p>
              </div>
              <div className="search-bar">
                <Search size={19} />
                <input ref={searchInputRef} aria-label="Search events" placeholder="Search events, artists, venues…" value={search.name} onChange={(event) => changeSearch("name", event.target.value)} />
                <span className="search-divider" />
                <button className="filter-toggle" onClick={() => setFiltersOpen(!filtersOpen)}><span>Filters</span><ChevronDown size={16} className={filtersOpen ? "chevron-up" : ""} /></button>
                <span className="search-hint"><kbd>⌘</kbd> K</span>
              </div>
              {filtersOpen && (
                <div className="filters-panel">
                  <label>Venue<input placeholder="Venue name" value={search.venue} onChange={(event) => changeSearch("venue", event.target.value)} /></label>
                  <label>Category<select value={search.category} onChange={(event) => changeSearch("category", event.target.value)}><option value="">All categories</option><option>concert</option><option>conference</option><option>sports</option><option>theatre</option></select></label>
                  <label>From<input type="date" value={search.from} onChange={(event) => changeSearch("from", event.target.value)} /></label>
                  <label>To<input type="date" value={search.to} onChange={(event) => changeSearch("to", event.target.value)} /></label>
                  <label>Min price<input type="number" min="0" placeholder="$0" value={search.minPrice} onChange={(event) => changeSearch("minPrice", event.target.value)} /></label>
                  <label>Max price<input type="number" min="0" placeholder="Any" value={search.maxPrice} onChange={(event) => changeSearch("maxPrice", event.target.value)} /></label>
                  <button className="filter-clear" onClick={() => setSearch({ name: "", venue: "", category: "", from: "", to: "", minPrice: "", maxPrice: "" })}>Clear filters</button>
                </div>
              )}
              <div className="events-toolbar"><span>{`${events.length} ${events.length === 1 ? "experience" : "experiences"} to explore`}</span><span>ORDERED BY DATE <ArrowDownRight size={14} /></span></div>
              {events.length ? (
                <div className="event-grid">
                  {events.map((event, index) => {
                    const started = new Date(event.startsAt).getTime() <= now;
                    const soldOut = event.seatsAvailable < 1;
                    const selectedTickets = soldOut
                      ? 1
                      : Math.min(event.seatsAvailable, Math.max(1, ticketCounts[event.id] ?? 1));
                    return (
                      <article className="event-card" key={event.id}>
                        <div className={`event-art ${categoryStyles[event.category.toLowerCase()] ?? "event-art--default"}`}>
                          <span className="event-index">0{index + 1}</span>
                          <span className="event-category">{event.category}</span>
                          <div className="art-orbit orbit-a" /><div className="art-orbit orbit-b" />
                          <span className="art-venue">{event.venue}</span>
                          {(soldOut || started) && <span className="event-status">{soldOut ? "SOLD OUT" : "STARTED"}</span>}
                        </div>
                        <div className="event-details">
                          <div className="event-date"><CalendarDays size={14} /> {formatDate(event.startsAt)} <span className="date-dot">·</span><Clock3 size={13} /> {formatTime(event.startsAt)}</div>
                          <h3>{event.name}</h3>
                          <div className="event-place"><MapPin size={14} /> {event.venue} <span>·</span> <span>{event.seatsAvailable} seats left</span></div>
                          <div className="event-card-bottom">
                            <div className="event-price"><span>FROM</span><strong>${event.price.toFixed(2)}</strong><small> / ticket</small></div>
                            <div className="book-controls">
                              <label className="sr-only" htmlFor={`tickets-${event.id}`}>Number of tickets</label>
                              <input id={`tickets-${event.id}`} type="number" min="1" max={Math.max(1, event.seatsAvailable)} value={selectedTickets} disabled={soldOut || started} onChange={(input) => setTicketCounts((current) => ({ ...current, [event.id]: Math.min(Math.max(1, event.seatsAvailable), Math.max(1, Number(input.target.value) || 1)) }))} />
                              <button className="book-button" disabled={soldOut || started || busy === event.id} onClick={() => void bookEvent(event)}>{soldOut ? "Sold out" : started ? "Started" : busy === event.id ? "Booking…" : "Book now"} <ArrowRight size={15} /></button>
                            </div>
                          </div>
                          {session.user.role === "admin" && <div className="admin-card-actions"><button onClick={() => startEditing(event)}>Edit</button><button onClick={() => void addSeats(event)}>Add seats</button><button onClick={() => void deleteEvent(event)}>Delete</button></div>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state"><div className="empty-icon"><Compass size={25} /></div>                <h3>No events match just yet.</h3><p>Try changing your search, or come back soon for something new.</p>{session.user.role === "admin" && <button className="button button-dark" onClick={() => setView("admin")}>Create an event <ArrowRight size={15} /></button>}</div>
              )}
              <div className="bottom-note"><span>GOOD NIGHTS ARE BETTER SHARED.</span><span>CURATED WITH A LITTLE MORE CARE <Sparkles size={13} /></span></div>
            </section>
          </>
        )}

        {view === "bookings" && (
          <section className="inner-page">
            <span className="eyebrow">YOUR LIVE MOMENTS</span><h1 className="page-title">My <em>bookings.</em></h1>
            <p className="page-subtitle">All your plans, all in one place. The good part is just beginning.</p>
            {bookings.length ? <div className="booking-list">{bookings.map((booking) => {
              const canCancel = booking.status === "confirmed" && new Date(booking.startsAt).getTime() > now;
              return <article className="booking-card" key={booking.id}>
                <div className="booking-date"><strong>{new Intl.DateTimeFormat("en", { month: "short" }).format(new Date(booking.startsAt)).toUpperCase()}</strong><span>{new Date(booking.startsAt).getDate()}</span></div>
                <div className="booking-info"><span className="eyebrow">{booking.eventCode} · {booking.category}</span><h2>{booking.eventName}</h2><p><CalendarDays size={14} /> {formatDate(booking.startsAt)} <MapPin size={14} /> {booking.venue}</p></div>
                <div className="booking-total"><span>{booking.tickets} {booking.tickets === 1 ? "ticket" : "tickets"}</span><strong>${booking.totalPrice.toFixed(2)}</strong><span className={booking.status === "confirmed" ? "status-confirmed" : "status-cancelled"}>{booking.status}</span></div>
                {canCancel && <button className="cancel-button" disabled={busy === booking.id} onClick={() => void cancelBooking(booking)}>{busy === booking.id ? "Cancelling…" : "Cancel booking"}</button>}
              </article>;
            })}</div> : <div className="empty-state"><div className="empty-icon"><Ticket size={25} /></div><h3>Your next great night is waiting.</h3><p>When you book tickets, they’ll show up here.</p><button className="button button-dark" onClick={() => setView("events")}>Browse events <ArrowRight size={15} /></button></div>}
          </section>
        )}

        {view === "admin" && session.user.role === "admin" && (
          <section className="inner-page admin-page">
            <span className="eyebrow">ADMIN STUDIO</span><h1 className="page-title">Make it <em>happen.</em></h1>
            <p className="page-subtitle">Create an event and give your audience a reason to show up.</p>
            <form className="admin-form" onSubmit={(event) => void saveEvent(event)}>
              <div className="admin-form-head"><div><span className="eyebrow">{editingId ? "EDIT THE DETAILS" : "ADD TO THE LINEUP"}</span><h2>{editingId ? "Update event" : "Create an event"}</h2></div>{editingId && <button className="text-button" type="button" onClick={() => { setEditingId(null); setEventForm(emptyEvent); }}>Cancel edit <X size={14} /></button>}</div>
              <div className="form-grid">
                <label>Event name<input required minLength={2} maxLength={120} value={eventForm.name} onChange={(event) => setEventForm({ ...eventForm, name: event.target.value })} placeholder="The Midnight Sessions" /></label>
                <label>Event code<input required minLength={2} maxLength={32} value={eventForm.eventCode} onChange={(event) => setEventForm({ ...eventForm, eventCode: event.target.value })} placeholder="MIDNIGHT-01" /></label>
                <label>Venue<input required minLength={2} maxLength={120} value={eventForm.venue} onChange={(event) => setEventForm({ ...eventForm, venue: event.target.value })} placeholder="The Grand Hall" /></label>
                <label>Category<select value={eventForm.category} onChange={(event) => setEventForm({ ...eventForm, category: event.target.value })}><option>concert</option><option>conference</option><option>sports</option><option>theatre</option></select></label>
                <label>Date & time<input type="datetime-local" required value={eventForm.startsAt} onChange={(event) => setEventForm({ ...eventForm, startsAt: event.target.value })} /></label>
                <label>Ticket price (USD)<input type="number" required min="0" step="0.01" value={eventForm.price} onChange={(event) => setEventForm({ ...eventForm, price: event.target.value })} /></label>
                <label>Seats available<input type="number" required min="0" step="1" value={eventForm.seatsAvailable} onChange={(event) => setEventForm({ ...eventForm, seatsAvailable: event.target.value })} /></label>
              </div>
              <button className="button button-dark" disabled={busy === "event-form"}>{busy === "event-form" ? "Saving…" : editingId ? "Save changes" : "Publish event"} <ArrowRight size={15} /></button>
            </form>
            <div className="admin-events-head"><h2>Upcoming lineup</h2><button className="text-button" onClick={() => setView("events")}>View public page <ArrowRight size={14} /></button></div>
            <div className="admin-list">{events.map((event) => <div className="admin-list-row" key={event.id}><span className="admin-list-date">{formatDate(event.startsAt)}</span><strong>{event.name}</strong><span>{event.eventCode}</span><span>{event.seatsAvailable} seats</span><div className="admin-row-actions"><button onClick={() => startEditing(event)}>Edit</button><button onClick={() => void addSeats(event)}>Add seats</button><button onClick={() => void deleteEvent(event)}>Delete</button></div></div>)}</div>
          </section>
        )}
      </main>
      <footer className="site-footer"><a className="brand" href="#" onClick={() => setView("events")}><span className="brand-mark"><Ticket size={16} /></span> encore<span>.</span></a><span>MAKE YOUR MOMENTS COUNT.</span><span>© 2026 ENCORE. SEE YOU OUT THERE.</span></footer>
    </div>
  );
}

export default App;
