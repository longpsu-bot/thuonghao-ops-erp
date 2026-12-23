        <Select
          id="selDefaultDay"
          disabled="{{ js_save_school_defaults.isFetching || Object.keys(tbl_school_defaults.changesetObject || {}).length > 0 }}"
          label="Ngày áp dụng"
          labelPosition="top"
          showSelectionIndicator={true}
          value="0"
        >
          <Option id="00030" label="Mặc định chung" value="0" />
          <Option id="00031" label="Thứ 2" value="1" />
          <Option id="00032" label="Thứ 3" value="2" />
          <Option id="00033" label="Thứ 4" value="3" />
          <Option id="00034" label="Thứ 5" value="4" />
          <Option id="00035" label="Thứ 6" value="5" />
        </Select>
        <Text
          id="txtWeekdayDefaultHelp"
          value="Ô trống ở một ngày trong tuần sẽ dùng sĩ số mặc định chung. Nhập 0 để đặt sĩ số bằng 0."
          verticalAlign="center"
        />
