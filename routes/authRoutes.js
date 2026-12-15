const express = require("express");
const router = express.Router();
const { register, login, logout, getMe, changePassword } = require("../controllers/authController");
const { protectAllowTempPassword } = require("../middleware/auth");

router.post("/register", register);
router.post("/login", login);
router.post("/logout", logout);
router.get("/me", protectAllowTempPassword, getMe);
router.post("/change-password", protectAllowTempPassword, changePassword);

module.exports = router;