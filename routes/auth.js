const router = require('express').Router();
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { User, Client, LoginLog } = require('../models');
const { authenticate } = require('../middleware/auth');
require('dotenv').config();

const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: process.env.EMAIL_PORT,
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

// OTP store in memory (use Redis in production)
const otpStore = {};

// ── Staff Login Step 1 ──
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password)
            return res.status(400).json({ success: false, message: 'Username and password required' });

        const user = await User.findOne({ username, is_active: true });
        if (!user || !(await user.comparePassword(password)))
            return res.status(401).json({ success: false, message: 'Invalid credentials' });

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        otpStore[user._id] = { otp, expires: Date.now() + 5 * 60 * 1000 };

        try {
            await transporter.sendMail({
                from: `"Hotel System" <${process.env.EMAIL_USER}>`,
                to: user.email,
                subject: 'Your Login OTP',
                html: `<h2>Login OTP</h2><p>Your code: <strong style="font-size:28px">${otp}</strong></p><p>Valid for 5 minutes.</p>`
            });
        } catch (e) { console.log('Email failed, demo OTP:', otp); }

        res.json({
            success: true, requireOTP: true,
            userId: user._id,
            message: 'OTP sent to your email',
            demoOTP: process.env.NODE_ENV !== 'production' ? otp : undefined
        });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ── Staff Login Step 2 - Verify OTP ──
router.post('/verify-otp', async (req, res) => {
    try {
        const { userId, otp } = req.body;
        const stored = otpStore[userId];
        if (!stored || Date.now() > stored.expires)
            return res.status(400).json({ success: false, message: 'OTP expired or invalid' });
        if (stored.otp !== otp.toString())
            return res.status(400).json({ success: false, message: 'Incorrect OTP' });

        delete otpStore[userId];
        const user = await User.findById(userId);

        await LoginLog.create({ user_id: user._id, user_type: 'staff', ip_address: req.ip });

        const token = jwt.sign(
            { id: user._id, username: user.username, role: user.role, type: 'staff' },
            process.env.JWT_SECRET, { expiresIn: '24h' }
        );
        res.json({ success: true, token, user: { id: user._id, username: user.username, full_name: user.full_name, role: user.role, email: user.email } });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ── Client Register ──
router.post('/client/register', async (req, res) => {
    try {
        const { username, password, full_name, email, phone, id_type, id_number } = req.body;
        const client = new Client({ username, password, full_name, email, phone, id_type, id_number });
        await client.save();
        res.json({ success: true, message: 'Account created successfully' });
    } catch (err) {
        if (err.code === 11000) return res.status(400).json({ success: false, message: 'Username or email already exists' });
        res.status(500).json({ success: false, message: err.message });
    }
});

// ── Client Login ──
router.post('/client/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const client = await Client.findOne({ username, is_active: true });
        if (!client || !(await client.comparePassword(password)))
            return res.status(401).json({ success: false, message: 'Invalid credentials' });

        const token = jwt.sign(
            { id: client._id, username: client.username, role: 'client', type: 'client' },
            process.env.JWT_SECRET, { expiresIn: '24h' }
        );
        res.json({ success: true, token, user: { id: client._id, username: client.username, full_name: client.full_name, email: client.email, role: 'client' } });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ── Logout ──
router.post('/logout', authenticate, async (req, res) => {
    try {
        if (req.user.type === 'staff') {
            await LoginLog.findOneAndUpdate(
                { user_id: req.user.id, logout_time: null },
                { logout_time: new Date() },
                { sort: { login_time: -1 } }
            );
        }
        res.json({ success: true, message: 'Logged out' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
