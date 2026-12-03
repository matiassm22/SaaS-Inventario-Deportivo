enum AlertLevel { critical, warning, optimal, overstock }

String _parseString(Object? value, [String fallback = '']) {
  if (value is String) return value;
  if (value is num || value is bool) return value.toString();
  return fallback;
}

int _parseInt(Object? value, [int fallback = 0]) {
  if (value is int) return value;
  if (value is num) return value.toInt();
  if (value is String) {
    final parsed = int.tryParse(value);
    if (parsed != null) return parsed;
  }
  return fallback;
}

class StoreItem {
  final String sku;
  final String sucursalCodigo;
  final String sucursalNombre;
  final String title;
  final String variant;
  int stockActual;
  final int stockMinimo;
  final String etaReposicion;
  AlertLevel level;
  bool isCounted;

  StoreItem({
    required this.sku,
    this.sucursalCodigo = 'SUC-01',
    this.sucursalNombre = 'Sucursal',
    required this.title,
    required this.variant,
    required this.stockActual,
    required this.stockMinimo,
    required this.etaReposicion,
    required this.level,
    this.isCounted = false,
  });

  String get compositeKey => '$sucursalCodigo:$sku';

  factory StoreItem.fromJson(Map<String, dynamic> json) {
    AlertLevel parsedLevel = AlertLevel.optimal;
    final lvl = _parseString(json['level']).toLowerCase();
    if (lvl == 'critical' || lvl == 'critico') {
      parsedLevel = AlertLevel.critical;
    } else if (lvl == 'warning' || lvl == 'preventivo') {
      parsedLevel = AlertLevel.warning;
    } else if (lvl == 'overstock' || lvl == 'sobrestock') {
      parsedLevel = AlertLevel.overstock;
    }

    final rawStock = _parseInt(json['stockActual'], 0);
    final rawMin = _parseInt(json['stockMinimo'], 0);

    return StoreItem(
      sku: _parseString(json['sku']),
      sucursalCodigo: _parseString(
        json['sucursalCodigo'] ?? json['sucursal_codigo'],
        'SUC-01',
      ),
      sucursalNombre: _parseString(
        json['sucursalNombre'] ?? json['sucursal_nombre'],
        'Sucursal',
      ),
      title: _parseString(json['title']),
      variant: _parseString(json['variant']),
      stockActual: rawStock < 0 ? 0 : rawStock,
      stockMinimo: rawMin < 0 ? 0 : rawMin,
      etaReposicion: _parseString(json['etaReposicion']),
      level: parsedLevel,
      isCounted: json['isCounted'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'sku': sku,
      'sucursalCodigo': sucursalCodigo,
      'sucursalNombre': sucursalNombre,
      'title': title,
      'variant': variant,
      'stockActual': stockActual,
      'stockMinimo': stockMinimo,
      'etaReposicion': etaReposicion,
      'level': level.name,
      'isCounted': isCounted,
    };
  }
}
