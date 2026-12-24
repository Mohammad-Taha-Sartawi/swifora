/// The company's tax details at the top of an invoice (driver and store):
/// its name, its licensed dealer number (رقم المشتغل المرخص) and its address,
/// set in the dashboard. The server sends `company` only when at least one is
/// set (swifora_backend/src/services/companyDetails.js); each invoice keeps
/// the details it was issued with. Its look too (the owner, 2026-12-24): a
/// phone number, a short note at the bottom and the Swifora logo.
library;

class InvoiceCompany {
  final String name;
  final String dealerNumber;
  final String address;
  final String phone;
  final String note;
  final bool showLogo;

  const InvoiceCompany({
    this.name = '',
    this.dealerNumber = '',
    this.address = '',
    this.phone = '',
    this.note = '',
    this.showLogo = false,
  });

  /// The details in [value] (the invoice's `company`), or null when there
  /// are none: then the invoice shows nothing of them.
  static InvoiceCompany? fromJson(Object? value) {
    if (value is! Map) return null;
    String text(Object? field) => field?.toString().trim() ?? '';
    final company = InvoiceCompany(
      name: text(value['name']),
      dealerNumber: text(value['dealerNumber']),
      address: text(value['address']),
      phone: text(value['phone']),
      note: text(value['note']),
      showLogo: value['showLogo'] == true,
    );
    return company.isEmpty ? null : company;
  }

  bool get isEmpty =>
      name.isEmpty &&
      dealerNumber.isEmpty &&
      address.isEmpty &&
      phone.isEmpty &&
      note.isEmpty &&
      !showLogo;
}
