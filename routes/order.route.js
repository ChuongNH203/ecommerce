const express = require('express');
const router = express.Router();
const { Order } = require('../models/order.model');
const { OrderItem } = require('../models/order-item');
const { Voucher } = require('../models/voucher.model');
const { verifyToken } = require('../middlewares/auths');
const { ProductVariants } = require('../models/products.model');
const { Products, ProductImages } = require('../models/products.model');
const { User } = require('../models/user.model');
const { Payment } = require('../models/payment.model');
const { Op } = require('sequelize');
router.post('/', verifyToken, async (req, res) => {
  const {
    shipping_address_id,
    payment_method,
    shipping_method,
    shipping_fee,
    voucher_code,
    items,
    total_amount,
  } = req.body;

  const user_id = req.userId; 

  try {
    let voucher_id = null;

    if (voucher_code) {
      const voucher = await Voucher.findOne({ where: { code: voucher_code } });
      if (voucher && voucher.is_active) {
        if (voucher.usage_limit > voucher.usage_count) {
          voucher_id = voucher.id;

          await voucher.update({ usage_limit: voucher.usage_limit - 1, usage_count: voucher.usage_count + 1 });
        } else {
          return res.status(400).json({ message: 'Voucher đã hết lượt sử dụng' });
        }
      } else {
        return res.status(400).json({ message: 'Voucher không hợp lệ hoặc đã hết hạn' });
      }
    }
    const order = await Order.create({
      user_id,
      shipping_address_id,
      payment_method,
      shipping_method,
      shipping_fee,
      voucher_code: voucher_code || null,  
      voucher_id: voucher_id,  
      total_amount: total_amount,
      order_status: 'Pending',
    });
    const orderItems = items.map(item => ({
      order_id: order.id,
      product_variant_id: item.product_variant_id,
      quantity: item.quantity,
      price: item.price,
      total_price: total_amount,
    }));

    await OrderItem.bulkCreate(orderItems);
    return res.status(201).json({ message: 'Đặt hàng thành công', order });
  } catch (err) {
    console.error('Error creating order:', err);
    return res.status(500).json({ message: 'Lỗi tạo đơn hàng', error: err.message });
  }
});

router.get('/', verifyToken, async (req, res) => {
  const user_id = req.userId;
  const limit = parseInt(req.query.limit) || 5;
  const offset = parseInt(req.query.offset) || 0;
  const status = req.query.status; 

  const whereCondition = { user_id };

  if (status && status !== 'TẤT CẢ') {
    whereCondition.order_status = status;
  }

  try {
    const orders = await Order.findAll({
      where: whereCondition,
      limit,
      offset,
      order: [['created_at', 'DESC']],
      include: [
        {
          model: User,
          attributes: ['full_name'],
        },
        {
          model: OrderItem,
          as: 'orderItems',
          include: [
            {
              model: ProductVariants,
              as: 'product_variant',
              include: [
                {
                  model: Products,
                  as: 'Product',
                  include: [
                    {
                      model: ProductImages,
                      as: 'images'
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    });

    res.json(orders);
  } catch (err) {
    console.error('Error fetching orders:', err);
    res.status(500).json({ message: 'Lỗi lấy danh sách đơn hàng', error: err.message });
  }
});

router.patch('/:id/status', async (req, res) => {
  const orderId = req.params.id;
  const { status } = req.body;

  console.log('📦 req.params.id:', orderId);
  console.log('📨 req.body:', req.body);

  const allowedStatuses = ['Pending', 'Processing', 'Shipping', 'Completed', 'Cancelled'];
  if (!allowedStatuses.includes(status)) {
    return res.status(400).json({ message: 'Trạng thái không hợp lệ' });
  }

  try {
    const order = await Order.findByPk(orderId, {
      include: ['orderItems'],
    });

    if (!order) return res.status(404).json({ message: 'Đơn hàng không tồn tại' });
    if (status === 'Completed' && order.order_status !== 'Completed') {
      const { ProductVariants } = require('../models/products.model');

      for (const item of order.orderItems) {
        const variant = await ProductVariants.findByPk(item.product_variant_id);
        if (variant) {
          variant.stock = Math.max(0, variant.stock - item.quantity);
          await variant.save();
        }
      }
    }

    order.order_status = status;
    await order.save();

    res.json({ message: 'Cập nhật trạng thái thành công', order });
  } catch (err) {
    console.error('Error updating status:', err);
    res.status(500).json({ message: 'Lỗi cập nhật trạng thái', error: err.message });
  }
});

router.get('/all', verifyToken, async (req, res) => {
  try {

    const orders = await Order.findAll({
      order: [['created_at', 'DESC']],  
      include: [
        {
          model: User,
          attributes: ['full_name','phone_number'],  
        },
        {
          model: OrderItem,
          as: 'orderItems',  
          include: [
            {
              model: ProductVariants,
              as: 'product_variant', 
              include: [
                {
                  model: Products,
                  as: 'Product', 
                  include: [
                    {
                      model: ProductImages,
                      as: 'images',  
                    }
                  ]
                }
              ]
            }
          ]
        },
        {
          model: Payment, 
          attributes: ['payment_status', 'amount', 'payment_method'], 
        }
      ]
    });

    res.status(200).json({ orders });
  } catch (err) {
    console.error('Error fetching orders:', err);
    res.status(500).json({ message: 'Lỗi lấy danh sách đơn hàng', error: err.message });
  }
});

router.get('/statistics', verifyToken, async (req, res) => {
  const { startDate, endDate } = req.query;

  try {
    const whereCondition = {};  

    // Kiểm tra nếu có lọc theo ngày
    if (startDate && endDate) {
      const start = new Date(startDate);
      const end = new Date(endDate);

      console.log("Start Date:", start);  
      console.log("End Date:", end);  

      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        whereCondition.created_at = {
          [Op.between]: [start, end],  
        };
        console.log("Where condition:", whereCondition);  
      } else {
        return res.status(400).json({ message: 'Ngày bắt đầu hoặc kết thúc không hợp lệ' });
      }
    }

    // Thêm điều kiện để loại bỏ các đơn hàng đã bị hủy
    whereCondition.order_status = {
      [Op.ne]: 'Cancelled',  // Không lấy đơn hàng có trạng thái là 'Cancelled'
    };

    console.log("Fetching orders with where condition:", whereCondition);  

    const orders = await Order.findAll({
      where: whereCondition,  
      order: [['created_at', 'DESC']],  
      include: [
        {
          model: User,
          attributes: ['full_name','phone_number'], 
        },
        {
          model: OrderItem,
          as: 'orderItems',
          include: [
            {
              model: ProductVariants,
              as: 'product_variant',
              include: [
                {
                  model: Products,
                  as: 'Product',
                  include: [
                    {
                      model: ProductImages,
                      as: 'images',  
                    }
                  ]
                }
              ]
            }
          ]
        },
        {
          model: Payment,
          attributes: ['payment_status', 'amount', 'payment_method'], 
        }
      ]
    });

    console.log("Fetched orders:", orders);

    res.status(200).json({ orders });
  } catch (err) {
    console.error('Error fetching orders:', err);
    res.status(500).json({ message: 'Lỗi lấy danh sách đơn hàng', error: err.message });
  }
});


router.post('/request-cancellation/:orderId', verifyToken, async (req, res) => {
  const { orderId } = req.params;
  const userId = req.userId;  

  try {
    const order = await Order.findOne({ where: { id: orderId, user_id: userId } });
    if (!order) {
      return res.status(404).json({ message: 'Đơn hàng không tồn tại' });
    }

    if (order.order_status === 'Completed' || order.cancellation_approved) {
      return res.status(400).json({ message: 'Không thể yêu cầu hủy đơn hàng này' });
    }

 
    if (!order.cancellation_requested) {
      order.cancellation_requested = true; 
      await order.save(); 
      return res.status(200).json({ message: 'Đã yêu cầu hủy đơn hàng' });
    }

    order.cancellation_requested = false; 
    await order.save();  
    return res.status(200).json({ message: 'Đã hủy yêu cầu hủy đơn hàng' });

  } catch (err) {
    console.error('Error requesting cancellation:', err);
    return res.status(500).json({ message: 'Lỗi yêu cầu hủy đơn hàng', error: err.message });
  }
});

router.get('/cancellation-requests', verifyToken, async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: {
        cancellation_requested: true,
        cancellation_approved: false,
      },
      include: [{ model: User, attributes: ['full_name'] }],
    });

    return res.status(200).json({ orders });
  } catch (err) {
    console.error('Error fetching cancellation requests:', err);
    return res.status(500).json({ message: 'Lỗi lấy danh sách yêu cầu hủy đơn hàng', error: err.message });
  }
});

router.post('/approve-cancellation/:orderId', verifyToken, async (req, res) => {
  const { orderId } = req.params;

  try {
    const order = await Order.findOne({ where: { id: orderId } });
    if (!order || !order.cancellation_requested) {
      return res.status(404).json({ message: 'Đơn hàng không tồn tại hoặc không yêu cầu hủy' });
    }

    order.cancellation_approved = true;
    order.order_status = 'Cancelled';  // Đơn hàng sẽ bị huỷ
    await order.save();

    return res.status(200).json({ message: 'Đơn hàng đã được hủy' });
  } catch (err) {
    console.error('Error approving cancellation:', err);
    return res.status(500).json({ message: 'Lỗi xác nhận hủy đơn hàng', error: err.message });
  }
});

router.post('/cancel-cancellation/:orderId', verifyToken, async (req, res) => {
  const { orderId } = req.params;
  try {
    const order = await Order.findOne({ where: { id: orderId } });

    if (!order) {
      return res.status(404).json({ message: 'Đơn hàng không tồn tại' });
    }

    if (order.order_status === 'Cancelled' || order.order_status === 'Completed') {
      return res.status(400).json({ message: 'Không thể hủy yêu cầu hủy đối với đơn hàng đã hủy hoặc hoàn thành' });
    }

    if (!order.cancellation_requested) {
      return res.status(400).json({ message: 'Không có yêu cầu hủy đơn hàng này' });
    }

    order.cancellation_requested = false;
    await order.save();

    return res.status(200).json({ message: 'Yêu cầu hủy đã được hủy thành công' });
  } catch (err) {
    console.error('Lỗi khi hủy yêu cầu hủy:', err);
    return res.status(500).json({ message: 'Lỗi khi hủy yêu cầu hủy', error: err.message });
  }
});

module.exports = router;
