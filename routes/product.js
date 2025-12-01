const express = require('express');
const Product = require('../models/Product');
const auth = require('../middleware/auth');
const upload = require('../middleware/multer');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const mongoose = require('mongoose');


// 1️⃣ CREATE PRODUCT + UPLOAD IMAGES
router.post('/', auth, upload.array('images', 5), async (req, res) => {
  try {
    const { name, quantity, price, status } = req.body; // 👈 include status

    if (!name || !quantity || !price) {
      return res.status(400).json({ msg: 'Please provide name, quantity, and price' });
    }

    const imagePaths = req.files ? req.files.map(f => f.path) : [];

    const product = await Product.create({
      name,
      quantity,
      price,
      status: status || "active", // 👈 default active
      userId: req.user._id,
      images: imagePaths
    });

    await product.populate('userId', 'name email');

    res.status(201).json({
      _id: product._id,
      name: product.name,
      quantity: product.quantity,
      price: product.price,
      status: product.status, // 👈 return status
      images: product.images,
      user: product.userId,
      createdAt: product.createdAt
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});


router.get('/', auth, async (req, res) => {
  try {
    const { page = 1, limit = 10, search, status = "active", ...filters } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    if (!req.user || !mongoose.Types.ObjectId.isValid(req.user._id)) {
      return res.status(400).json({ msg: 'Invalid user ID' });
    }

    // ✅ Base match
    const match = { userId: new mongoose.Types.ObjectId(req.user._id) };

    // ✅ Status filter (default: active)
    if (status !== "all") {
      match.status = status; // active / inactive
    }

    // ✅ Extra filters
    Object.entries(filters).forEach(([key, value]) => {
      if (key.includes('[')) {
        const [field, operator] = key.split('[');
        const op = operator.replace(']', '');
        if (!match[field]) match[field] = {};
        match[field]['$' + op] = isNaN(value) ? value : parseFloat(value);
      } else {
        match[key] = value;
      }
    });

    // ✅ Search filter
    if (search) {
      match.name = { $regex: search, $options: 'i' };
    }

    const result = await Product.aggregate([
      { $match: match },
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          data: [
            { $skip: skip },
            { $limit: parseInt(limit) },
            {
              $lookup: {
                from: 'users',
                localField: 'userId',
                foreignField: '_id',
                as: 'user'
              }
            },
            { $unwind: '$user' },
            {
              $project: {
                _id: 1,
                name: 1,
                quantity: 1,
                price: 1,
                status: 1,
                images: 1,
                createdAt: 1,
                'user._id': 1,
                'user.name': 1,
                'user.email': 1
              }
            }
          ]
        }
      }
    ]);

    const total = result[0].metadata[0] ? result[0].metadata[0].total : 0;
    res.json({
      page: parseInt(page),
      limit: parseInt(limit),
      total,
      totalPages: Math.ceil(total / limit),
      data: result[0].data
    });
  } catch (err) {
    console.error('Aggregation Error:', err);
    res.status(500).json({ msg: 'Server error while fetching products' });
  }
});

// 3️⃣ UPDATE PRODUCT
router.put('/:id', auth, async (req, res) => {
  try {
    const updateData = req.body;

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id }, 
      { $set: updateData },
      { new: true, runValidators: true }
    ).populate('userId', 'name email');

    if (!product) {
      return res.status(403).json({ msg: 'Not allowed' });
    }
    await product.save();
    res.json(product);
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Server error' });
  }
});


// 4️⃣ DELETE PRODUCT + IMAGES
router.delete('/:id', auth, async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, userId: req.user._id });
    if (!product) return res.status(404).json({ msg: 'Product not found or not authorized' });

    if (product.images && Array.isArray(product.images)) {
      product.images.forEach(imagePath => {
        const fullPath = path.join(__dirname, '..', imagePath);
        fs.unlink(fullPath, err => {
          if (err) console.error(`Failed to delete image ${imagePath}:`, err.message);
        });
      });
    }

    await Product.deleteOne({ _id: req.params.id });
    res.json({ msg: 'Product and its images deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error.message);
    res.status(500).json({ msg: 'Server error while deleting product' });
  }
});


// 5️⃣ UPLOAD MORE IMAGES
router.post('/:id/images', auth, upload.array('images', 5), async (req, res) => {
  const product = await Product.findOne({ _id: req.params.id, userId: req.user._id });
  if (!product) return res.status(403).json({ msg: 'Not allowed' });

  product.images.push(...req.files.map(f => f.path));
  await product.save();

  await product.populate('userId', 'name email');
  res.json(product);
});


// 6️⃣ GET PRODUCTS BY USER ID (public route)
router.get('/user/:userId', async (req, res) => {
  try {
    const products = await Product.find({ userId: req.params.userId })
      .populate('userId', 'name email');
    res.json(products);
  } catch (err) {
    res.status(500).json({ msg: 'Server error' });
  }
});

// 7️⃣ EXTRA: MAP EXAMPLE
router.get('/map/example', auth, async (req, res) => {
  try {
    const products = await Product.find({ userId: req.user._id });

    // Use JS .map() to transform data
    const result = products.map(p => ({
      id: p._id,
      name: p.name.toUpperCase(),
      priceWithTax: p.price * 1.18   // add 18% tax
    }));

    res.json(result);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});


// 8️⃣ EXTRA: REDUCE EXAMPLE (total price calculation)
router.get('/reduce/example', auth, async (req, res) => {
  try {
    const products = await Product.find({ userId: req.user._id });

    // Use JS .reduce() to calculate total
    const totalValue = products.reduce((acc, p) => acc + p.price * p.quantity, 0);
 
    res.json({ totalInventoryValue: totalValue });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});


// 9️⃣ EXTRA: GROUP EXAMPLE (MongoDB $group aggregate)
router.get('/group/example', auth, async (req, res) => {
  try {
    const result = await Product.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.user._id) } },
      {
        $group: {
          _id: "$category",            // group by category
          totalProducts: { $sum: 1 },
          totalQuantity: { $sum: "$quantity" },
          totalSales: { $sum: { $multiply: ["$price", "$quantity"] } }
        }
      }
    ]);

    res.json(result);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});


// 🔟 EXTRA: PUSH EXAMPLE (collect all product names per category)
router.get('/push/example', auth, async (req, res) => {
  try {
    const result = await Product.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.user._id) } },
      {
        $group: {
          _id: "$category",
          productNames: { $push: "$name" }   // push product names into array
        }
      }
    ]);

    res.json(result);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// FIND DUPLICATES
router.get('/duplicates', auth, async (req, res) => {
  try {
    const duplicates = await Product.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.user._id) } },
      {
        $group: {
          _id: { name: "$name", userId: "$userId" }, // group by name + user
          count: { $sum: 1 },
          docs: { $push: "$$ROOT" } // push full docs into array
        }
      },
      { $match: { count: { $gt: 1 } } } // keep only duplicates
    ]);

    res.json(duplicates);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// REMOVE DUPLICATES (keep one copy)
router.delete('/duplicates/remove', auth, async (req, res) => {
  try {
    const duplicates = await Product.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.user._id) } },
      {
        $group: {
          _id: { name: "$name", userId: "$userId" },
          ids: { $push: "$_id" },
          count: { $sum: 1 }
        }
      },
      { $match: { count: { $gt: 1 } } }
    ]);

    // Collect IDs to delete (skip first one in each group)
    const idsToDelete = duplicates.flatMap(d => d.ids.slice(1));

    if (idsToDelete.length > 0) {
      await Product.deleteMany({ _id: { $in: idsToDelete } });
    }

    res.json({ msg: "Duplicates removed", removedCount: idsToDelete.length });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

router.get('/test', (req, res) => {
  res.send('✅ Products router is working');
});

// 📅 Get ACTIVE products created in a specific month & year
router.get('/monthly', auth, async (req, res) => {
  try {
    let { month, year } = req.query;

    const now = new Date();
    year = parseInt(year) || now.getFullYear();
    month = parseInt(month) || (now.getMonth() + 1);

    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0, 23, 59, 59);

    const products = await Product.find({
      userId: req.user._id,
      status: 'active', // ✅ only active products
      createdAt: { $gte: firstDay, $lte: lastDay }
    }).populate('userId', 'name email');

    res.json({
      month,
      year,
      total: products.length,
      products: products.map(p => ({
        _id: p._id,
        name: p.name,
        quantity: p.quantity,
        price: p.price,
        images: p.images,
        status: p.status,   // ✅ include status
        createdAt: p.createdAt,
        user: p.userId
      }))
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// 📊 Get stats for a specific month (active vs inactive)
router.get('/monthly/stats', auth, async (req, res) => {
  try {
    let { month, year } = req.query;

    const now = new Date();
    year = parseInt(year) || now.getFullYear();
    month = parseInt(month) || (now.getMonth() + 1);

    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0, 23, 59, 59);

    const stats = await Product.aggregate([
      {
        $match: {
          userId: new mongoose.Types.ObjectId(req.user._id),
          createdAt: { $gte: firstDay, $lte: lastDay }
        }
      },
      {
        $group: {
          _id: "$status", //group by status (active/inactive)
          totalProducts: { $sum: 1 },
          totalQuantity: { $sum: "$quantity" },
          totalSales: { $sum: { $multiply: ["$price", "$quantity"] } }
        }
      }
    ]);

    // Reformat response: split active vs inactive
    let active = { totalProducts: 0, totalQuantity: 0, totalSales: 0 };
    let inactive = { totalProducts: 0, totalQuantity: 0, totalSales: 0 };

    stats.forEach(stat => {
      if (stat._id === "active") active = stat;
      if (stat._id === "inactive") inactive = stat;
    });

    res.json({
      month,
      year,
      active,
      inactive
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});



// 📝 Update product status (active / inactive)
router.patch('/:id/status', auth, async (req, res) => {
  try {
    const { status } = req.body;

    // validate status
    if (!["active", "inactive"].includes(status)) {
      return res.status(400).json({ msg: "Status must be 'active' or 'inactive'" });
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id }, // ensure product belongs to user
      { status },
      { new: true }
    ).populate('userId', 'name email');

    if (!product) {
      return res.status(404).json({ msg: "Product not found" });
    }

    res.json({
      msg: "Product status updated successfully",
      product: {
        _id: product._id,
        name: product.name,
        quantity: product.quantity,
        price: product.price,
        status: product.status,  // ✅ updated status
        images: product.images,
        user: product.userId,
        createdAt: product.createdAt
      }
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET single product by ID
router.get('/:id', auth, async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, userId: req.user._id })
      .populate('userId', 'name email');
    if (!product) return res.status(404).json({ msg: 'Product not found' });
    res.json(product);
  } catch (err) {
    res.status(500).json({ msg: 'Server error' });
  }
});


module.exports = router;
