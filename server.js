require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "change_this_secret_in_production";

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgresql://postgres:password@localhost:5432/edu_center",
});

const ALLOWED_ATTENDANCE = new Set(["present", "absent", "late"]);
const ALLOWED_LEAD_STATUSES = new Set([
  "new",
  "contacted",
  "trial",
  "converted",
  "rejected",
]);
const ALLOWED_PAYMENT_METHODS = new Set(["cash", "card", "click", "payme"]);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_REGEX = /^\d{4}-\d{2}$/;

function getMonthStart(monthStr) {
  return `${monthStr}-01`;
}

// ==========================================
// AUTENTIFIKATSIYA VA ROLLAR MIDDLEWARE
// ==========================================

function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Token talab qilinadi" });
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Token yaroqsiz yoki muddati o'tgan" });
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Bu amal uchun ruxsat yo'q" });
    }
    next();
  };
}

// ==========================================
// 1. AUTH ENDPOINTLAR
// ==========================================

app.post("/api/auth/register-director", async (req, res) => {
  const { fullName, phone, password } = req.body;
  if (!fullName || !phone || !password) {
    return res.status(400).json({ error: "fullName, phone va password majburiy" });
  }

  try {
    const existing = await pool.query("SELECT COUNT(*)::int AS cnt FROM users");
    if (existing.rows[0].cnt > 0) {
      return res.status(403).json({
        error: "Tizimda foydalanuvchilar mavjud. Yangi xodimni direktor qo'shadi",
      });
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (full_name, phone, password_hash, role)
       VALUES ($1, $2, $3, 'director')
       RETURNING id, full_name, phone, role`,
      [fullName.trim(), phone.trim(), hash]
    );

    res.status(201).json({ director: rows[0] });
  } catch (err) {
    console.error("register-director xatosi:", err);
    res.status(500).json({ error: "Direktor yaratishda xatolik" });
  }
});

app.post("/api/users", authRequired, allowRoles("director"), async (req, res) => {
  const { fullName, phone, password, role } = req.body;
  if (!fullName || !phone || !password || !["director", "admin", "teacher"].includes(role)) {
    return res.status(400).json({ error: "Noto'g'ri ma'lumotlar" });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (full_name, phone, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, phone, role, is_active`,
      [fullName.trim(), phone.trim(), hash, role]
    );
    res.status(201).json({ user: rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "Bu telefon raqam allaqachon ro'yxatdan o'tgan" });
    }
    res.status(500).json({ error: "Foydalanuvchi yaratishda xatolik" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { phone, password } = req.body;
  if (!phone || !password) {
    return res.status(400).json({ error: "Telefon va parol majburiy" });
  }

  try {
    const { rows } = await pool.query(
      "SELECT id, full_name, phone, password_hash, role, is_active FROM users WHERE phone = $1",
      [phone.trim()]
    );
    const user = rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({ error: "Login yoki parol noto'g'ri" });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: "Login yoki parol noto'g'ri" });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role, fullName: user.full_name },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        phone: user.phone,
        role: user.role,
      },
    });
  } catch (err) {
    console.error("login xatosi:", err);
    res.status(500).json({ error: "Kirishda xatolik" });
  }
});

// ==========================================
// 2. KURSLAR VA GURUHLAR
// ==========================================

app.get("/api/groups", authRequired, async (req, res) => {
  try {
    const params = [];
    let where = "WHERE g.is_active = TRUE";
    if (req.user.role === "teacher") {
      params.push(req.user.id);
      where += ` AND g.teacher_id = $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT g.id, g.name, g.room_name, g.schedule_days, g.schedule_time,
              c.name AS course_name, u.full_name AS teacher_name
       FROM groups g
       JOIN courses c ON c.id = g.course_id
       JOIN users u ON u.id = g.teacher_id
       ${where}
       ORDER BY g.id ASC`,
      params
    );
    res.json({ groups: rows });
  } catch (err) {
    res.status(500).json({ error: "Guruhlarni olishda xatolik" });
  }
});

app.post("/api/courses", authRequired, allowRoles("director", "admin"), async (req, res) => {
  const { name, monthlyPrice, teacherSharePercent } = req.body;
  if (!name || Number(monthlyPrice) < 0) {
    return res.status(400).json({ error: "Kurs nomi va narxi majburiy" });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO courses (name, monthly_price, teacher_share_percent)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name.trim(), Number(monthlyPrice), Number(teacherSharePercent ?? 40)]
    );
    res.status(201).json({ course: rows[0] });
  } catch (err) {
    res.status(500).json({ error: "Kurs yaratishda xatolik" });
  }
});

app.post("/api/groups", authRequired, allowRoles("director", "admin"), async (req, res) => {
  const { courseId, teacherId, name, roomName, scheduleDays, scheduleTime } = req.body;
  if (!courseId || !teacherId || !name || !roomName || !scheduleDays || !scheduleTime) {
    return res.status(400).json({ error: "Barcha guruh maydonlari majburiy" });
  }

  try {
    const conflict = await pool.query(
      `SELECT id, name, room_name, teacher_id
       FROM groups
       WHERE is_active = TRUE
         AND schedule_days = $1
         AND schedule_time = $2
         AND (room_name = $3 OR teacher_id = $4)`,
      [scheduleDays.trim(), scheduleTime.trim(), roomName.trim(), Number(teacherId)]
    );

    if (conflict.rowCount > 0) {
      return res.status(409).json({
        error: "Jadval to'qnashuvi: shu kun va vaqtda xona yoki o'qituvchi band",
        conflicts: conflict.rows,
      });
    }

    const { rows } = await pool.query(
      `INSERT INTO groups (course_id, teacher_id, name, room_name, schedule_days, schedule_time)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        Number(courseId),
        Number(teacherId),
        name.trim(),
        roomName.trim(),
        scheduleDays.trim(),
        scheduleTime.trim(),
      ]
    );

    res.status(201).json({ group: rows[0] });
  } catch (err) {
    console.error("create group xatosi:", err);
    res.status(500).json({ error: "Guruh yaratishda xatolik" });
  }
});

// ==========================================
// 3. LIDLAR (CRM VORONKASI) VA O'QUVCHILAR
// ==========================================

app.get("/api/leads", authRequired, allowRoles("director", "admin"), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT l.*, c.name AS course_name
       FROM leads l
       LEFT JOIN courses c ON c.id = l.course_id
       ORDER BY l.created_at DESC
       LIMIT 100`
    );
    res.json({ leads: rows });
  } catch (err) {
    res.status(500).json({ error: "Lidlarni olishda xatolik" });
  }
});

app.post("/api/leads", authRequired, allowRoles("director", "admin"), async (req, res) => {
  const { fullName, phone, courseId, nextFollowupAt, notes } = req.body;
  if (!fullName || !phone) {
    return res.status(400).json({ error: "fullName va phone majburiy" });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO leads (full_name, phone, course_id, next_followup_at, notes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        fullName.trim(),
        phone.trim(),
        courseId ? Number(courseId) : null,
        nextFollowupAt || null,
        notes || null,
      ]
    );
    res.status(201).json({ lead: rows[0] });
  } catch (err) {
    res.status(500).json({ error: "Lid qo'shishda xatolik" });
  }
});

app.patch("/api/leads/:id", authRequired, allowRoles("director", "admin"), async (req, res) => {
  const leadId = Number(req.params.id);
  const { status, nextFollowupAt, rejectReason, notes } = req.body;

  if (!Number.isInteger(leadId) || leadId <= 0) {
    return res.status(400).json({ error: "Noto'g'ri lead ID" });
  }
  if (status && !ALLOWED_LEAD_STATUSES.has(status)) {
    return res.status(400).json({ error: "Noto'g'ri lid statusi" });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE leads
       SET status = COALESCE($1, status),
           next_followup_at = COALESCE($2, next_followup_at),
           reject_reason = COALESCE($3, reject_reason),
           notes = COALESCE($4, notes)
       WHERE id = $5
       RETURNING *`,
      [status || null, nextFollowupAt || null, rejectReason || null, notes || null, leadId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "Lid topilmadi" });
    }
    res.json({ lead: rows[0] });
  } catch (err) {
    res.status(500).json({ error: "Lidni yangilashda xatolik" });
  }
});

app.post(
  "/api/leads/:id/convert",
  authRequired,
  allowRoles("director", "admin"),
  async (req, res) => {
    const leadId = Number(req.params.id);
    const { groupId, parentPhone, discountPercent } = req.body;

    if (!Number.isInteger(leadId) || leadId <= 0 || !Number(groupId)) {
      return res.status(400).json({ error: "leadId va groupId majburiy" });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const leadRes = await client.query("SELECT * FROM leads WHERE id = $1", [leadId]);
      if (leadRes.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Lid topilmadi" });
      }
      const lead = leadRes.rows[0];

      const studentRes = await client.query(
        `INSERT INTO students (full_name, phone, parent_phone, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING *`,
        [lead.full_name, lead.phone, parentPhone || null]
      );
      const student = studentRes.rows[0];

      await client.query(
        `INSERT INTO group_students (group_id, student_id, discount_percent)
         VALUES ($1, $2, $3)`,
        [Number(groupId), student.id, Number(discountPercent ?? 0)]
      );

      await client.query(`UPDATE leads SET status = 'converted' WHERE id = $1`, [leadId]);

      await client.query("COMMIT");
      res.status(201).json({ message: "O'quvchiga aylantirildi", student });
    } catch (err) {
      await client.query("ROLLBACK");
      console.error("convert lead xatosi:", err);
      res.status(500).json({ error: "O'quvchiga aylantirishda xatolik" });
    } finally {
      client.release();
    }
  }
);

// ==========================================
// 4. DAVOMAT
// ==========================================

app.get("/api/attendance", authRequired, async (req, res) => {
  const groupId = Number(req.query.groupId);
  const { lessonDate } = req.query;

  if (!Number.isInteger(groupId) || groupId <= 0 || !DATE_REGEX.test(lessonDate || "")) {
    return res.status(400).json({ error: "groupId va lessonDate (YYYY-MM-DD) majburiy" });
  }

  try {
    if (req.user.role === "teacher") {
      const grp = await pool.query(
        "SELECT id FROM groups WHERE id = $1 AND teacher_id = $2",
        [groupId, req.user.id]
      );
      if (grp.rowCount === 0) {
        return res.status(403).json({ error: "Bu guruh sizga biriktirilmagan" });
      }
    }

    const { rows } = await pool.query(
      `SELECT
         s.id AS student_id,
         s.full_name,
         s.phone,
         s.parent_phone,
         COALESCE(a.status, 'present') AS status
       FROM group_students gs
       JOIN students s ON s.id = gs.student_id
       LEFT JOIN attendance a
         ON a.group_id = gs.group_id
        AND a.student_id = s.id
        AND a.lesson_date = $2::date
       WHERE gs.group_id = $1
         AND s.status IN ('active', 'trial')
       ORDER BY s.full_name ASC`,
      [groupId, lessonDate]
    );

    res.json({ groupId, lessonDate, students: rows });
  } catch (err) {
    console.error("GET /api/attendance xatosi:", err);
    res.status(500).json({ error: "Davomatni olishda xatolik" });
  }
});

app.post("/api/attendance", authRequired, async (req, res) => {
  const groupId = Number(req.body.groupId);
  const { lessonDate, records } = req.body;

  if (!Number.isInteger(groupId) || groupId <= 0 || !DATE_REGEX.test(lessonDate || "")) {
    return res.status(400).json({ error: "groupId va lessonDate (YYYY-MM-DD) majburiy" });
  }
  if (!Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: "records bo'sh bo'lmasligi kerak" });
  }

  const uniqueMap = new Map();
  for (const item of records) {
    const studentId = Number(item.studentId);
    if (!Number.isInteger(studentId) || studentId <= 0 || !ALLOWED_ATTENDANCE.has(item.status)) {
      return res.status(400).json({ error: "Noto'g'ri studentId yoki status" });
    }
    uniqueMap.set(studentId, item.status);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const groupRes = await client.query(
      "SELECT id, name, teacher_id FROM groups WHERE id = $1 AND is_active = TRUE",
      [groupId]
    );
    if (groupRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Faol guruh topilmadi" });
    }

    const group = groupRes.rows[0];
    if (req.user.role === "teacher" && group.teacher_id !== req.user.id) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Bu guruh davomatini belgilash huquqingiz yo'q" });
    }

    const savedRecords = [];
    const absentStudents = [];

    for (const [studentId, status] of uniqueMap.entries()) {
      const memberRes = await client.query(
        `SELECT s.id, s.full_name, s.parent_phone
         FROM group_students gs
         JOIN students s ON s.id = gs.student_id
         WHERE gs.group_id = $1 AND s.id = $2`,
        [groupId, studentId]
      );
      if (memberRes.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          error: `ID ${studentId} o'quvchi bu guruhga biriktirilmagan`,
        });
      }

      const { rows } = await client.query(
        `INSERT INTO attendance (group_id, student_id, lesson_date, status, marked_by)
         VALUES ($1, $2, $3::date, $4, $5)
         ON CONFLICT (group_id, student_id, lesson_date)
         DO UPDATE SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by
         RETURNING id, group_id, student_id, lesson_date, status`,
        [groupId, studentId, lessonDate, status, req.user.id]
      );
      savedRecords.push(rows[0]);

      if (status === "absent") {
        absentStudents.push(memberRes.rows[0]);
      }
    }

    await client.query("COMMIT");

    res.status(201).json({
      message: "Davomat saqlandi",
      groupId,
      lessonDate,
      totalSaved: savedRecords.length,
      absentCount: absentStudents.length,
      absentStudents,
      records: savedRecords,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("POST /api/attendance xatosi:", err);
    res.status(500).json({ error: "Davomatni saqlashda xatolik" });
  } finally {
    client.release();
  }
});

// ==========================================
// 5. TO'LOV QABUL QILISH, CHEGIRMA VA QARZDORLIK
// ==========================================

app.post("/api/payments", authRequired, allowRoles("director", "admin"), async (req, res) => {
  const { studentId, groupId, amount, forMonth, paymentMethod } = req.body;
  const method = paymentMethod || "cash";

  if (
    !Number.isInteger(Number(studentId)) ||
    !Number.isInteger(Number(groupId)) ||
    Number(amount) <= 0 ||
    !MONTH_REGEX.test(forMonth || "") ||
    !ALLOWED_PAYMENT_METHODS.has(method)
  ) {
    return res.status(400).json({
      error: "studentId, groupId, musbat amount, forMonth (YYYY-MM) va to'lov turi majburiy",
    });
  }

  const monthStart = getMonthStart(forMonth);

  try {
    const infoRes = await pool.query(
      `SELECT
         s.full_name,
         g.name AS group_name,
         ROUND(c.monthly_price * (1 - gs.discount_percent / 100.0), 2) AS expected_amount,
         COALESCE((
           SELECT SUM(p.amount)
           FROM payments p
           WHERE p.student_id = gs.student_id
             AND p.group_id = gs.group_id
             AND p.is_archived = FALSE
             AND DATE_TRUNC('month', p.for_month) = DATE_TRUNC('month', $3::date)
         ), 0) AS already_paid
       FROM group_students gs
       JOIN students s ON s.id = gs.student_id
       JOIN groups g ON g.id = gs.group_id
       JOIN courses c ON c.id = g.course_id
       WHERE gs.student_id = $1 AND gs.group_id = $2`,
      [Number(studentId), Number(groupId), monthStart]
    );

    if (infoRes.rowCount === 0) {
      return res.status(404).json({ error: "O'quvchi yoki guruh bog'lanmasi topilmadi" });
    }

    const { rows } = await pool.query(
      `INSERT INTO payments (student_id, group_id, amount, for_month, payment_method, received_by)
       VALUES ($1, $2, $3, $4::date, $5, $6)
       RETURNING *`,
      [Number(studentId), Number(groupId), Number(amount), monthStart, method, req.user.id]
    );

    const meta = infoRes.rows[0];
    const totalPaidAfter = Number(meta.already_paid) + Number(amount);
    const remainingDebt = Math.max(Number(meta.expected_amount) - totalPaidAfter, 0);

    res.status(201).json({
      message: "To'lov saqlandi",
      payment: rows[0],
      expectedAmount: Number(meta.expected_amount),
      totalPaidForMonth: totalPaidAfter,
      remainingDebt,
    });
  } catch (err) {
    console.error("POST /api/payments xatosi:", err);
    res.status(500).json({ error: "To'lovni saqlashda xatolik" });
  }
});

app.get(
  "/api/finance/debtors",
  authRequired,
  allowRoles("director", "admin"),
  async (req, res) => {
    const monthParam = req.query.month;
    if (!MONTH_REGEX.test(monthParam || "")) {
      return res.status(400).json({ error: "month parametrini YYYY-MM formatda bering" });
    }

    const monthStart = getMonthStart(monthParam);

    try {
      const { rows } = await pool.query(
        `SELECT
           s.id AS student_id,
           s.full_name AS student_name,
           s.phone,
           s.parent_phone,
           g.id AS group_id,
           g.name AS group_name,
           gs.discount_percent,
           ROUND(c.monthly_price * (1 - gs.discount_percent / 100.0), 2) AS required_amount,
           COALESCE(SUM(p.amount) FILTER (WHERE p.is_archived = FALSE), 0) AS paid_amount,
           GREATEST(
             ROUND(c.monthly_price * (1 - gs.discount_percent / 100.0), 2) -
             COALESCE(SUM(p.amount) FILTER (WHERE p.is_archived = FALSE), 0),
             0
           ) AS debt_amount
         FROM group_students gs
         JOIN students s ON s.id = gs.student_id AND s.status = 'active'
         JOIN groups g ON g.id = gs.group_id AND g.is_active = TRUE
         JOIN courses c ON c.id = g.course_id
         LEFT JOIN payments p
           ON p.student_id = s.id
          AND p.group_id = g.id
          AND DATE_TRUNC('month', p.for_month) = DATE_TRUNC('month', $1::date)
         GROUP BY
           s.id, s.full_name, s.phone, s.parent_phone,
           g.id, g.name, gs.discount_percent, c.monthly_price
         ORDER BY debt_amount DESC, s.full_name ASC`,
        [monthStart]
      );

      res.json({ month: monthParam, students: rows });
    } catch (err) {
      console.error("GET /api/finance/debtors xatosi:", err);
      res.status(500).json({ error: "Qarzdorlik hisobotini olishda xatolik" });
    }
  }
);

// ==========================================
// 6. O'QITUVCHI MAOSHI HISOBI VA TO'LASH
// ==========================================

app.get(
  "/api/finance/salaries",
  authRequired,
  allowRoles("director"),
  async (req, res) => {
    const monthParam = req.query.month;
    if (!MONTH_REGEX.test(monthParam || "")) {
      return res.status(400).json({ error: "month parametrini YYYY-MM formatda bering" });
    }

    const monthStart = getMonthStart(monthParam);

    try {
      const { rows } = await pool.query(
        `WITH collected AS (
           SELECT
             g.teacher_id,
             COALESCE(SUM(p.amount), 0) AS total_collected,
             COALESCE(SUM(p.amount * (c.teacher_share_percent / 100.0)), 0) AS earned_salary
           FROM payments p
           JOIN groups g ON g.id = p.group_id
           JOIN courses c ON c.id = g.course_id
           WHERE p.is_archived = FALSE
             AND DATE_TRUNC('month', p.for_month) = DATE_TRUNC('month', $1::date)
           GROUP BY g.teacher_id
         ),
         payouts AS (
           SELECT
             teacher_id,
             COALESCE(SUM(paid_amount), 0) AS already_paid_out
           FROM teacher_payouts
           WHERE DATE_TRUNC('month', for_month) = DATE_TRUNC('month', $1::date)
           GROUP BY teacher_id
         )
         SELECT
           u.id AS teacher_id,
           u.full_name AS teacher_name,
           COALESCE(col.total_collected, 0) AS total_collected_from_students,
           ROUND(COALESCE(col.earned_salary, 0), 2) AS earned_salary,
           ROUND(COALESCE(po.already_paid_out, 0), 2) AS paid_out,
           ROUND(GREATEST(COALESCE(col.earned_salary, 0) - COALESCE(po.already_paid_out, 0), 0), 2) AS balance_due
         FROM users u
         LEFT JOIN collected col ON col.teacher_id = u.id
         LEFT JOIN payouts po ON po.teacher_id = u.id
         WHERE u.role = 'teacher' AND u.is_active = TRUE
         ORDER BY u.full_name ASC`,
        [monthStart]
      );

      res.json({ month: monthParam, teachers: rows });
    } catch (err) {
      console.error("GET /api/finance/salaries xatosi:", err);
      res.status(500).json({ error: "Maosh hisobotini olishda xatolik" });
    }
  }
);

app.post(
  "/api/finance/salaries/payout",
  authRequired,
  allowRoles("director"),
  async (req, res) => {
    const { teacherId, forMonth, paidAmount, note } = req.body;
    if (!Number(teacherId) || !MONTH_REGEX.test(forMonth || "") || Number(paidAmount) <= 0) {
      return res.status(400).json({ error: "teacherId, forMonth va paidAmount majburiy" });
    }

    try {
      const { rows } = await pool.query(
        `INSERT INTO teacher_payouts (teacher_id, for_month, paid_amount, note, paid_by)
         VALUES ($1, $2::date, $3, $4, $5)
         RETURNING *`,
        [Number(teacherId), getMonthStart(forMonth), Number(paidAmount), note || null, req.user.id]
      );
      res.status(201).json({ message: "Maosh to'lovi qayd etildi", payout: rows[0] });
    } catch (err) {
      res.status(500).json({ error: "Maosh to'lovini saqlashda xatolik" });
    }
  }
);

app.listen(PORT, () => {
  console.log(`O'quv markazi serveri http://localhost:${PORT} da ishga tushdi`);
});