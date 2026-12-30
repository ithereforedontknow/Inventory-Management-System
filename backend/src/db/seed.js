const bcrypt = require("bcryptjs");
const pool = require("./pool");
const config = require("../config");
const { migrate } = require("./migrate");

async function seed() {
  // Wait for MySQL to be ready before running migrations.
  let ready = false;
  for (let i = 1; i <= 30; i++) {
    try {
      await pool.query("SELECT 1");
      ready = true;
      break;
    } catch {
      console.log(`Waiting for DB... attempt ${i}/30`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  if (!ready) {
    throw new Error("Could not connect to database");
  }

  await migrate();
  console.log("Schema ready.");

  // Seed the initial administrator account.
  const [[{ count: userCount }]] = await pool.query(
    "SELECT COUNT(*) AS count FROM users",
  );
  if (userCount === 0) {
    const hash = await bcrypt.hash(config.ADMIN_PASSWORD, 12);
    await pool.query(
      "INSERT INTO users (username, password_hash, role) VALUES ('admin', ?, 'admin')",
      [hash],
    );
    console.log("Admin user created.");
  } else {
    console.log("Users already exist, skipping admin seed.");
  }

  // Seed demo inventory only on a brand-new data set.
  const [[{ count: itemCount }]] = await pool.query(
    "SELECT COUNT(*) AS count FROM inventory_items",
  );
  if (itemCount === 0) {
    await pool.query(`
      INSERT INTO inventory_items (name, count_beginning, lead_time, price) VALUES
      ('Sample Item 1', 100, 3, 10.50),
      ('Sample Item 2', 100, 3, 25.00),
      ('Sample Item 3', 100, 3, 5.75),
      ('Sample Item 4', 100, 3, 15.20)
    `);
    console.log("Sample inventory created.");
  }

  console.log("Seed complete.");
}

module.exports = seed;
