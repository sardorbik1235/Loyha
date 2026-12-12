CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('director', 'admin', 'teacher')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS courses (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    monthly_price NUMERIC(12, 2) NOT NULL CHECK (monthly_price >= 0),
    teacher_share_percent NUMERIC(5, 2) NOT NULL DEFAULT 40.00
        CHECK (teacher_share_percent >= 0 AND teacher_share_percent <= 100)
);

CREATE TABLE IF NOT EXISTS groups (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES courses(id),
    teacher_id INT NOT NULL REFERENCES users(id),
    name VARCHAR(100) NOT NULL,
    room_name VARCHAR(50) NOT NULL,
    schedule_days VARCHAR(50) NOT NULL,
    schedule_time VARCHAR(30) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS leads (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    course_id INT REFERENCES courses(id),
    status VARCHAR(25) NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'contacted', 'trial', 'converted', 'rejected')),
    next_followup_at TIMESTAMP,
    reject_reason TEXT,
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS students (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    parent_phone VARCHAR(20),
    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('trial', 'active', 'frozen', 'left')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS group_students (
    id SERIAL PRIMARY KEY,
    group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0.00
        CHECK (discount_percent >= 0 AND discount_percent <= 100),
    joined_at DATE NOT NULL DEFAULT CURRENT_DATE,
    UNIQUE (group_id, student_id)
);

CREATE TABLE IF NOT EXISTS attendance (
    id SERIAL PRIMARY KEY,
    group_id INT NOT NULL REFERENCES groups(id),
    student_id INT NOT NULL REFERENCES students(id),
    lesson_date DATE NOT NULL,
    status VARCHAR(15) NOT NULL CHECK (status IN ('present', 'absent', 'late')),
    marked_by INT REFERENCES users(id),
    UNIQUE (group_id, student_id, lesson_date)
);

CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id),
    group_id INT NOT NULL REFERENCES groups(id),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    for_month DATE NOT NULL,
    payment_method VARCHAR(20) NOT NULL DEFAULT 'cash'
        CHECK (payment_method IN ('cash', 'card', 'click', 'payme')),
    received_by INT REFERENCES users(id),
    paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS teacher_payouts (
    id SERIAL PRIMARY KEY,
    teacher_id INT NOT NULL REFERENCES users(id),
    for_month DATE NOT NULL,
    paid_amount NUMERIC(12, 2) NOT NULL CHECK (paid_amount > 0),
    note TEXT,
    paid_by INT REFERENCES users(id),
    paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);